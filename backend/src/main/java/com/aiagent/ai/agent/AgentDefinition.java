package com.aiagent.ai.agent;

import com.aiagent.ai.tools.AgentTool;
import com.aiagent.ai.tools.ToolContext;
import com.aiagent.entity.AgentType;

import java.util.List;

/**
 * An independent conversational agent: its own persona/system prompt and its own tool set.
 * Agents share the orchestration and LLM integration but never each other's tools or conversations.
 */
public interface AgentDefinition {

    AgentType type();

    String displayName();

    String description();

    String welcomeMessage();

    List<String> suggestedPrompts();

    String systemPrompt(ToolContext context);

    List<AgentTool> tools();
}
