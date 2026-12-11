package com.aiagent.dto;

import com.aiagent.entity.AgentType;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.List;

public final class ChatDtos {
    private ChatDtos() {
    }

    public record ChatRequest(Long conversationId, @NotBlank @Size(max = 4000) String message) {
    }

    public record MessageDto(Long id, String role, String content, JsonNode uiBlocks, Instant createdAt) {
    }

    public record ChatResponse(Long conversationId, AgentType agentType, String title, MessageDto reply) {
    }

    public record ConversationDto(Long id, AgentType agentType, String title, Instant createdAt, Instant updatedAt) {
    }

    public record ConversationDetailDto(ConversationDto conversation, List<MessageDto> messages) {
    }

    public record RenameConversationRequest(@NotBlank @Size(max = 200) String title) {
    }

    public record AgentInfoDto(AgentType type, String name, String description, String welcomeMessage,
                               List<String> suggestedPrompts, boolean aiConfigured, List<String> tools) {
    }
}
