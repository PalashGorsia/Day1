package com.aiagent.controller;

import com.aiagent.ai.agent.AgentOrchestrator;
import com.aiagent.ai.agent.AgentRegistry;
import com.aiagent.ai.llm.LlmClient;
import com.aiagent.ai.tools.AgentTool;
import com.aiagent.dto.ChatDtos.*;
import com.aiagent.entity.AgentType;
import com.aiagent.security.CurrentUser;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/agents")
@RequiredArgsConstructor
public class AgentController {

    private final AgentRegistry registry;
    private final AgentOrchestrator orchestrator;
    private final LlmClient llmClient;

    @GetMapping
    public List<AgentInfoDto> list() {
        return registry.all().stream().map(a -> new AgentInfoDto(a.type(), a.displayName(), a.description(),
                a.welcomeMessage(), a.suggestedPrompts(), llmClient.isConfigured(),
                a.tools().stream().map(AgentTool::name).toList())).toList();
    }

    @PostMapping("/{agent}/chat")
    public ChatResponse chat(@PathVariable String agent, @Valid @RequestBody ChatRequest req) {
        AgentType type = AgentType.fromPath(agent);
        return orchestrator.chat(CurrentUser.get(), type, req.conversationId(), req.message());
    }
}
