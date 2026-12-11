package com.aiagent.ai.llm;

import java.util.List;

/** Provider-neutral chat model types. */
public final class LlmModels {
    private LlmModels() {
    }

    public enum Role { SYSTEM, USER, ASSISTANT, TOOL }

    public record ToolCall(String id, String name, String argumentsJson) {
    }

    public record ChatMessage(Role role, String content, List<ToolCall> toolCalls, String toolCallId) {
        public static ChatMessage system(String content) {
            return new ChatMessage(Role.SYSTEM, content, List.of(), null);
        }

        public static ChatMessage user(String content) {
            return new ChatMessage(Role.USER, content, List.of(), null);
        }

        public static ChatMessage assistant(String content, List<ToolCall> toolCalls) {
            return new ChatMessage(Role.ASSISTANT, content, toolCalls == null ? List.of() : toolCalls, null);
        }

        public static ChatMessage tool(String toolCallId, String content) {
            return new ChatMessage(Role.TOOL, content, List.of(), toolCallId);
        }

        public boolean hasToolCalls() {
            return toolCalls != null && !toolCalls.isEmpty();
        }
    }

    /** JSON-schema described function the model may call. {@code parameters} is a JSON schema object. */
    public record ToolSpec(String name, String description, Object parameters) {
    }

    public record LlmRequest(List<ChatMessage> messages, List<ToolSpec> tools) {
    }

    public record Usage(int promptTokens, int completionTokens) {
    }

    public record LlmResponse(String content, List<ToolCall> toolCalls, String finishReason, Usage usage) {
        public boolean hasToolCalls() {
            return toolCalls != null && !toolCalls.isEmpty();
        }
    }
}
