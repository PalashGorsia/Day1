package com.aiagent.clinic.service;

import com.aiagent.exception.ApiException;
import org.springframework.http.HttpStatus;

public class SlotUnavailableException extends ApiException {
    public SlotUnavailableException(String message) {
        super(HttpStatus.CONFLICT, "SLOT_UNAVAILABLE", message);
    }
}
