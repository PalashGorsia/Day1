package com.aiagent.ai.llm;

import com.aiagent.ai.llm.LlmModels.*;
import com.aiagent.config.AppProperties;
import com.aiagent.exception.AiUnavailableException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

/**
 * OpenAI Chat Completions client with native function/tool calling.
 * Works with any OpenAI-compatible endpoint via OPENAI_BASE_URL. The API key never leaves the server.
 */
@Component
public class OpenAiChatClient implements LlmClient {

    private static final Logger log = LoggerFactory.getLogger(OpenAiChatClient.class);

    private final AppProperties.Ai.OpenAi config;
    private final ObjectMapper mapper;
    private final RestClient http;

    public OpenAiChatClient(AppProperties props, ObjectMapper mapper) {
        this.config = props.ai().openai();
        this.mapper = mapper;
        // JDK HttpClient sends fixed-length request bodies, which every OpenAI-compatible endpoint accepts.
        var httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
        var factory = new JdkClientHttpRequestFactory(httpClient);
        factory.setReadTimeout(Duration.ofSeconds(Math.max(5, config.timeoutSeconds())));
        this.http = RestClient.builder()
                .baseUrl(config.baseUrl())
                .requestFactory(factory)
                .defaultHeader(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
                .build();
    }

    @Override
    public boolean isConfigured() {
        return config.configured();
    }

    @Override
    public String modelName() {
        return config.model();
    }

    @Override
    public LlmResponse chat(LlmRequest request) {
        if (!isConfigured()) {
            throw new AiUnavailableException("The AI assistant is not configured. Set OPENAI_API_KEY on the server.");
        }
        if (config.freeModelsOnly() && !config.modelIsFree()) {
            // Hard stop before any network call so a paid model can never be billed.
            log.error("Refusing to call paid model '{}' while OPENAI_FREE_MODELS_ONLY=true", config.model());
            throw new AiUnavailableException("The configured AI model is not a free model, and only free models are allowed.");
        }
        ObjectNode body = buildBody(request);
        JsonNode response;
        try {
            String raw = http.post().uri("/chat/completions")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + config.apiKey())
                    .body(mapper.writeValueAsString(body))
                    .retrieve()
                    .body(String.class);
            // Parse ourselves: some OpenAI-compatible gateways send a non-JSON content type.
            response = raw == null || raw.isBlank() ? null : mapper.readTree(raw);
        } catch (RestClientResponseException e) {
            int status = e.getStatusCode().value();
            log.warn("OpenAI call failed with HTTP {}: {}", status, truncate(e.getResponseBodyAsString(), 500));
            throw new AiUnavailableException(switch (status) {
                case 401, 403 -> "The AI provider rejected the server's API key. Check OPENAI_API_KEY.";
                case 404 -> "The configured AI model '" + config.model() + "' is not available. Check OPENAI_MODEL.";
                case 429 -> "The AI service is busy or the quota was exceeded. Please try again shortly.";
                default -> status >= 500 ? "The AI service is temporarily unavailable. Please try again."
                        : "The AI service could not process the request.";
            });
        } catch (ResourceAccessException e) {
            log.warn("OpenAI unreachable: {}", e.getMessage());
            throw new AiUnavailableException("Could not reach the AI service. Please try again.");
        } catch (RestClientException | com.fasterxml.jackson.core.JsonProcessingException e) {
            log.warn("Invalid response from AI service: {}", e.getMessage());
            throw new AiUnavailableException("The AI service returned an invalid response. Please try again.");
        }
        return parse(response);
    }

    ObjectNode buildBody(LlmRequest request) {
        ObjectNode body = mapper.createObjectNode();
        body.put("model", config.model());
        if (config.temperature() != null) {
            body.put("temperature", config.temperature());
        }
        ArrayNode messages = body.putArray("messages");
        for (ChatMessage m : request.messages()) {
            ObjectNode n = messages.addObject();
            n.put("role", m.role().name().toLowerCase());
            switch (m.role()) {
                case TOOL -> {
                    n.put("tool_call_id", m.toolCallId());
                    n.put("content", m.content() == null ? "" : m.content());
                }
                case ASSISTANT -> {
                    if (m.content() != null) {
                        n.put("content", m.content());
                    } else {
                        n.putNull("content");
                    }
                    if (m.hasToolCalls()) {
                        ArrayNode calls = n.putArray("tool_calls");
                        for (ToolCall c : m.toolCalls()) {
                            ObjectNode cn = calls.addObject();
                            cn.put("id", c.id());
                            cn.put("type", "function");
                            ObjectNode fn = cn.putObject("function");
                            fn.put("name", c.name());
                            fn.put("arguments", c.argumentsJson() == null ? "{}" : c.argumentsJson());
                        }
                    }
                }
                default -> n.put("content", m.content() == null ? "" : m.content());
            }
        }
        if (request.tools() != null && !request.tools().isEmpty()) {
            ArrayNode tools = body.putArray("tools");
            for (ToolSpec t : request.tools()) {
                ObjectNode tn = tools.addObject();
                tn.put("type", "function");
                ObjectNode fn = tn.putObject("function");
                fn.put("name", t.name());
                fn.put("description", t.description());
                fn.set("parameters", mapper.valueToTree(t.parameters()));
            }
            body.put("tool_choice", "auto");
        }
        return body;
    }

    LlmResponse parse(JsonNode response) {
        JsonNode choice = response == null ? null : response.path("choices").path(0);
        if (choice == null || choice.isMissingNode()) {
            throw new AiUnavailableException("The AI service returned an empty response.");
        }
        JsonNode msg = choice.path("message");
        List<ToolCall> calls = new ArrayList<>();
        for (JsonNode c : msg.path("tool_calls")) {
            calls.add(new ToolCall(c.path("id").asText(), c.path("function").path("name").asText(),
                    c.path("function").path("arguments").asText("{}")));
        }
        String content = msg.hasNonNull("content") ? msg.get("content").asText() : null;
        JsonNode u = response.path("usage");
        return new LlmResponse(content, calls, choice.path("finish_reason").asText(null),
                new Usage(u.path("prompt_tokens").asInt(), u.path("completion_tokens").asInt()));
    }

    private static String truncate(String s, int max) {
        return s == null || s.length() <= max ? s : s.substring(0, max) + "…";
    }
}
