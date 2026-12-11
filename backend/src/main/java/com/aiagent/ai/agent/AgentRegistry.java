package com.aiagent.ai.agent;

import com.aiagent.entity.AgentType;
import com.aiagent.exception.NotFoundException;
import org.springframework.stereotype.Component;

import java.util.Collection;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Component
public class AgentRegistry {

    private final Map<AgentType, AgentDefinition> agents = new EnumMap<>(AgentType.class);

    public AgentRegistry(List<AgentDefinition> definitions) {
        for (AgentDefinition d : definitions) {
            if (agents.put(d.type(), d) != null) {
                throw new IllegalStateException("Duplicate agent definition for " + d.type());
            }
            Set<String> names = new HashSet<>();
            d.tools().forEach(t -> {
                if (!names.add(t.name())) {
                    throw new IllegalStateException("Duplicate tool " + t.name() + " in agent " + d.type());
                }
            });
        }
    }

    public AgentDefinition get(AgentType type) {
        AgentDefinition d = agents.get(type);
        if (d == null) {
            throw new NotFoundException("Agent not available: " + type);
        }
        return d;
    }

    public Collection<AgentDefinition> all() {
        return agents.values();
    }
}
