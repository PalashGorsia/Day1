package com.aiagent.ai.tools;

/**
 * Structured content rendered by the chat UI as a card (doctor list, slot picker, product list,
 * confirmation...). Built from real tool results only — never from model text.
 */
public record UiBlock(String type, Object data) {
}
