package com.aiagent.ai.tools;

import java.util.Map;

/** A backend operation an agent may invoke through LLM tool calling. */
public interface AgentTool {

    String name();

    String description();

    /** JSON schema of the arguments object. */
    Map<String, Object> parameters();

    /**
     * Executes the tool. Implementations may throw {@link ToolArgumentException} or
     * {@link com.aiagent.exception.ApiException}; the orchestrator converts them into error results.
     */
    ToolResult execute(ToolArgs args, ToolContext context);

    /** Convenience for building tools from lambdas. */
    static AgentTool of(String name, String description, Map<String, Object> parameters,
                        java.util.function.BiFunction<ToolArgs, ToolContext, ToolResult> fn) {
        return new AgentTool() {
            public String name() {
                return name;
            }

            public String description() {
                return description;
            }

            public Map<String, Object> parameters() {
                return parameters;
            }

            public ToolResult execute(ToolArgs args, ToolContext context) {
                return fn.apply(args, context);
            }
        };
    }
}
