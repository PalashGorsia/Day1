package com.aiagent.ai.tools;

import com.aiagent.entity.AgentType;
import com.aiagent.security.AppUserPrincipal;

/** Who is calling the tool and from which conversation. Tools must enforce authorization with it. */
public record ToolContext(AppUserPrincipal user, Long conversationId, AgentType agentType) {
}
