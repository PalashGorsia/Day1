package com.aiagent.ai.agent;

import com.aiagent.ai.llm.LlmClient;
import com.aiagent.ai.llm.LlmModels.*;
import com.aiagent.ai.tools.*;
import com.aiagent.config.AppProperties;
import com.aiagent.dto.ChatDtos.ChatResponse;
import com.aiagent.entity.AgentType;
import com.aiagent.entity.Conversation;
import com.aiagent.entity.Message;
import com.aiagent.entity.MessageRole;
import com.aiagent.exception.AiUnavailableException;
import com.aiagent.exception.ApiException;
import com.aiagent.security.AppUserPrincipal;
import com.aiagent.service.ConversationService;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Runs one conversational turn for an agent:
 * persist user message → [LLM ↔ tool execution loop] → persist final reply with UI blocks.
 * <p>
 * No database transaction is held open while waiting for the LLM; each persistence step and each tool call runs in
 * its own transaction, so a confirmed booking/order is durable even if a later LLM call fails.
 */
@Service
public class AgentOrchestrator {

    private static final Logger log = LoggerFactory.getLogger(AgentOrchestrator.class);
    private static final int MAX_OLD_TOOL_CONTENT = 6000;

    private final AgentRegistry registry;
    private final LlmClient llm;
    private final ConversationService conversations;
    private final ObjectMapper mapper;
    private final int maxIterations;
    private final int historyWindow;

    public AgentOrchestrator(AgentRegistry registry, LlmClient llm, ConversationService conversations,
                             ObjectMapper mapper, AppProperties props) {
        this.registry = registry;
        this.llm = llm;
        this.conversations = conversations;
        this.mapper = mapper;
        this.maxIterations = Math.max(1, props.ai().maxToolIterations());
        this.historyWindow = Math.max(4, props.ai().historyWindow());
    }

    public ChatResponse chat(AppUserPrincipal user, AgentType type, Long conversationId, String userText) {
        AgentDefinition agent = registry.get(type);
        if (!llm.isConfigured()) {
            throw new AiUnavailableException("The AI assistant is not configured. Ask an administrator to set OPENAI_API_KEY.");
        }
        Conversation conversation = conversations.openForChat(user.id(), type, conversationId, userText);
        Message userMessage = conversations.append(conversation.getId(), MessageRole.USER, userText.strip(),
                null, null, null, null);

        ToolContext ctx = new ToolContext(user, conversation.getId(), type);
        Map<String, AgentTool> tools = agent.tools().stream()
                .collect(Collectors.toMap(AgentTool::name, Function.identity(), (a, b) -> a, LinkedHashMap::new));
        List<ToolSpec> specs = tools.values().stream()
                .map(t -> new ToolSpec(t.name(), t.description(), t.parameters())).toList();
        List<ChatMessage> history = loadHistory(conversation.getId());
        Map<String, UiBlock> blocks = new LinkedHashMap<>();
        boolean actedThisTurn = false;

        for (int iteration = 0; iteration < maxIterations; iteration++) {
            List<ChatMessage> request = new ArrayList<>(history.size() + 1);
            request.add(ChatMessage.system(agent.systemPrompt(ctx)));
            request.addAll(history);

            LlmResponse response;
            try {
                response = llm.chat(new LlmRequest(request, specs));
            } catch (RuntimeException ex) {
                AiUnavailableException e = ex instanceof AiUnavailableException a ? a : unexpected(ex, conversation.getId());
                if (!actedThisTurn) {
                    conversations.rollbackUserMessage(conversation.getId(), userMessage.getId());
                    throw e;
                }
                // Tools already ran (e.g. a booking succeeded): keep their real results visible to the user.
                return finish(conversation, type, "I completed the steps shown above, but I'm having trouble "
                        + "reaching the AI service to finish my reply. " + e.getMessage(), blocks);
            }

            if (!response.hasToolCalls()) {
                return finish(conversation, type, response.content(), blocks);
            }

            actedThisTurn = true;
            conversations.append(conversation.getId(), MessageRole.ASSISTANT, blankToNull(response.content()),
                    toJson(response.toolCalls()), null, null, null);
            history.add(ChatMessage.assistant(blankToNull(response.content()), response.toolCalls()));

            for (ToolCall call : response.toolCalls()) {
                ToolResult result = execute(tools, call, ctx);
                String payload = toJson(modelView(result));
                conversations.append(conversation.getId(), MessageRole.TOOL, payload, null, call.id(), call.name(), null);
                history.add(ChatMessage.tool(call.id(), payload));
                // keep the latest block of each type so the reply shows the freshest state
                result.uiBlocks().forEach(b -> {
                    blocks.remove(b.type());
                    blocks.put(b.type(), b);
                });
            }
        }
        log.warn("Agent {} hit the tool-iteration limit in conversation {}", type, conversation.getId());
        return finish(conversation, type, "I'm sorry, I couldn't complete that request. Could you rephrase it "
                + "or break it into smaller steps?", blocks);
    }

    private static AiUnavailableException unexpected(RuntimeException ex, Long conversationId) {
        log.error("Unexpected LLM client failure in conversation {}", conversationId, ex);
        return new AiUnavailableException("The AI service failed unexpectedly. Please try again.");
    }

    ToolResult execute(Map<String, AgentTool> tools, ToolCall call, ToolContext ctx) {
        AgentTool tool = tools.get(call.name());
        if (tool == null) {
            return ToolResult.error("Unknown tool '" + call.name() + "'. Use only the tools provided.");
        }
        JsonNode args;
        try {
            args = mapper.readTree(call.argumentsJson() == null || call.argumentsJson().isBlank() ? "{}" : call.argumentsJson());
        } catch (JsonProcessingException e) {
            return ToolResult.error("Tool arguments were not valid JSON.");
        }
        long start = System.nanoTime();
        ToolResult result;
        try {
            result = tool.execute(new ToolArgs(args), ctx);
        } catch (ToolArgumentException e) {
            result = ToolResult.error("Invalid arguments: " + e.getMessage());
        } catch (ApiException e) {
            result = ToolResult.error(e.getMessage());
        } catch (RuntimeException e) {
            log.error("Tool {} failed in conversation {}", call.name(), ctx.conversationId(), e);
            result = ToolResult.error("The system could not complete this action due to an internal error. "
                    + "Do not claim it succeeded.");
        }
        log.info("tool={} agent={} conversation={} success={} durationMs={}", call.name(), ctx.agentType(),
                ctx.conversationId(), result.success(), (System.nanoTime() - start) / 1_000_000);
        return result;
    }

    private ChatResponse finish(Conversation conversation, AgentType type, String content, Map<String, UiBlock> blocks) {
        String text = blankToNull(content);
        if (text == null && blocks.isEmpty()) {
            text = "I'm sorry, I didn't quite get that. Could you rephrase?";
        }
        Message reply = conversations.append(conversation.getId(), MessageRole.ASSISTANT, text, null, null, null,
                blocks.isEmpty() ? null : toJson(new ArrayList<>(blocks.values())));
        return new ChatResponse(conversation.getId(), type, conversation.getTitle(), conversations.toMessageDto(reply));
    }

    /** Rebuilds model context from persisted messages: windowed, starting at a user turn, tool pairs intact. */
    List<ChatMessage> loadHistory(Long conversationId) {
        List<Message> recent = conversations.recent(conversationId, historyWindow);
        int start = 0;
        while (start < recent.size() && recent.get(start).getRole() != MessageRole.USER) {
            start++;
        }
        List<ChatMessage> out = new ArrayList<>();
        Set<String> pendingCalls = new HashSet<>();
        int lastUserIndex = -1;
        for (int i = recent.size() - 1; i >= start; i--) {
            if (recent.get(i).getRole() == MessageRole.USER) {
                lastUserIndex = i;
                break;
            }
        }
        for (int i = start; i < recent.size(); i++) {
            Message m = recent.get(i);
            switch (m.getRole()) {
                case USER -> out.add(ChatMessage.user(m.getContent()));
                case ASSISTANT -> {
                    List<ToolCall> calls = fromJson(m.getToolCalls());
                    if (calls.isEmpty()) {
                        if (m.getContent() != null && !m.getContent().isBlank()) {
                            out.add(ChatMessage.assistant(m.getContent(), List.of()));
                        }
                    } else {
                        out.add(ChatMessage.assistant(m.getContent(), calls));
                        calls.forEach(c -> pendingCalls.add(c.id()));
                    }
                }
                case TOOL -> {
                    if (pendingCalls.remove(m.getToolCallId())) {
                        String content = m.getContent();
                        if (i < lastUserIndex && content != null && content.length() > MAX_OLD_TOOL_CONTENT) {
                            content = content.substring(0, MAX_OLD_TOOL_CONTENT)
                                    + "…(truncated; call the tool again for current data)";
                        }
                        out.add(ChatMessage.tool(m.getToolCallId(), content));
                    }
                }
            }
        }
        return sanitize(out);
    }

    /** Drops assistant tool-call messages whose results are missing (e.g. after a crash) to keep the API happy. */
    static List<ChatMessage> sanitize(List<ChatMessage> messages) {
        List<ChatMessage> out = new ArrayList<>();
        for (int i = 0; i < messages.size(); i++) {
            ChatMessage m = messages.get(i);
            if (m.role() == Role.ASSISTANT && m.hasToolCalls()) {
                Set<String> needed = m.toolCalls().stream().map(ToolCall::id).collect(Collectors.toSet());
                int j = i + 1;
                List<ChatMessage> results = new ArrayList<>();
                while (j < messages.size() && messages.get(j).role() == Role.TOOL) {
                    results.add(messages.get(j));
                    needed.remove(messages.get(j).toolCallId());
                    j++;
                }
                if (needed.isEmpty()) {
                    out.add(m);
                    out.addAll(results);
                } else if (m.content() != null && !m.content().isBlank()) {
                    out.add(ChatMessage.assistant(m.content(), List.of()));
                }
                i = j - 1;
            } else if (m.role() != Role.TOOL) {
                out.add(m);
            }
        }
        return out;
    }

    private Map<String, Object> modelView(ToolResult r) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("success", r.success());
        if (r.success()) {
            m.put("data", r.data());
        } else {
            m.put("error", r.error());
        }
        return m;
    }

    private String toJson(Object o) {
        try {
            return mapper.writeValueAsString(o);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private List<ToolCall> fromJson(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        try {
            return mapper.readValue(json, new TypeReference<List<ToolCall>>() {
            });
        } catch (JsonProcessingException e) {
            log.warn("Ignoring unreadable tool_calls JSON: {}", e.getMessage());
            return List.of();
        }
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s;
    }
}
