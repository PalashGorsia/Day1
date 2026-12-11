package com.aiagent.clinic.agent;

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
public class ClinicAgent implements AgentDefinition {

    private final ClinicTools clinicTools;
    private final PromptLoader promptLoader;
    private final PromptVariables promptVariables;
    private final AppProperties props;

    @Override
    public AgentType type() {
        return AgentType.CLINIC;
    }

    @Override
    public String displayName() {
        return "Clinic AI Assistant";
    }

    @Override
    public String description() {
        return "Find the right doctor and book, reschedule or cancel appointments at " + props.clinic().name() + ".";
    }

    @Override
    public String welcomeMessage() {
        return "Hello! I'm Clara, the virtual receptionist at " + props.clinic().name()
                + ". I can help you find a doctor and book, reschedule or cancel an appointment. "
                + "Which kind of specialist are you looking for? (If this is a medical emergency, please call your "
                + "local emergency number right away.)";
    }

    @Override
    public List<String> suggestedPrompts() {
        return List.of(
                "I'd like to see a cardiologist next week",
                "Which specialties do you have?",
                "When is the earliest dermatology appointment?",
                "Show my upcoming appointments",
                "I need to reschedule my appointment");
    }

    @Override
    public String systemPrompt(ToolContext context) {
        var vars = promptVariables.common(context);
        vars.put("clinic_name", props.clinic().name());
        return promptLoader.render("clinic-system.md", vars);
    }

    @Override
    public List<AgentTool> tools() {
        return clinicTools.all();
    }
}
