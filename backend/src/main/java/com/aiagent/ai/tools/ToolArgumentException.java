package com.aiagent.ai.tools;

/** The model supplied missing or malformed arguments; reported back to it so it can correct itself. */
public class ToolArgumentException extends RuntimeException {
    public ToolArgumentException(String message) {
        super(message);
    }
}
