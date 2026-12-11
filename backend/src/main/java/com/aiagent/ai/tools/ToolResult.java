package com.aiagent.ai.tools;

import java.util.List;

/**
 * Outcome of a tool execution. {@code data}/{@code error} are sent to the model;
 * {@code uiBlocks} are shown to the user.
 */
public record ToolResult(boolean success, Object data, String error, List<UiBlock> uiBlocks) {

    public static ToolResult ok(Object data, UiBlock... blocks) {
        return new ToolResult(true, data, null, List.of(blocks));
    }

    public static ToolResult error(String message) {
        return new ToolResult(false, null, message, List.of());
    }
}
