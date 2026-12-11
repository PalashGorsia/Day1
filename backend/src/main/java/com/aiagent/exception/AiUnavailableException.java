package com.aiagent.exception;

import org.springframework.http.HttpStatus;

/** The LLM provider is not configured or could not be reached. */
public class AiUnavailableException extends ApiException {
    public AiUnavailableException(String message) {
        super(HttpStatus.SERVICE_UNAVAILABLE, "AI_UNAVAILABLE", message);
    }
}
