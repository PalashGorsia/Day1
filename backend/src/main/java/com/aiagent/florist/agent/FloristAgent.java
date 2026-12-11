package com.aiagent.florist.agent;

import com.aiagent.ai.agent.AgentDefinition;
import com.aiagent.ai.agent.PromptVariables;
import com.aiagent.ai.prompts.PromptLoader;
import com.aiagent.ai.tools.AgentTool;
import com.aiagent.ai.tools.ToolContext;
import com.aiagent.config.AppProperties;
import com.aiagent.entity.AgentType;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.List;

@Component
@RequiredArgsConstructor
public class FloristAgent implements AgentDefinition {

    private final FloristTools floristTools;
    private final PromptLoader promptLoader;
    private final PromptVariables promptVariables;
    private final AppProperties props;

    @Override
    public AgentType type() {
        return AgentType.FLORIST;
    }

    @Override
    public String displayName() {
        return "Florist AI Assistant";
    }

    @Override
    public String description() {
        return "Get flower recommendations, order bouquets for delivery and track orders at " + props.florist().name() + ".";
    }

    @Override
    public String welcomeMessage() {
        return "Hi! I'm Flora from " + props.florist().name() + " 🌸 I can recommend flowers, arrange delivery and "
                + "track your orders. What's the occasion, and do you have a budget in mind?";
    }

    @Override
    public List<String> suggestedPrompts() {
        return List.of(
                "Birthday flowers under $60",
                "Something romantic for our anniversary",
                "Show me your sympathy arrangements",
                "What are the delivery options?",
                "Track my order");
    }

    @Override
    public String systemPrompt(ToolContext context) {
        var vars = promptVariables.common(context);
        vars.put("shop_name", props.florist().name());
        vars.put("currency", props.florist().currency());
        return promptLoader.render("florist-system.md", vars);
    }

    @Override
    public List<AgentTool> tools() {
        return floristTools.all();
    }
}
