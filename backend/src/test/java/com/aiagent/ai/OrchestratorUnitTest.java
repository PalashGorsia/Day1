package com.aiagent.ai;

import com.aiagent.ai.agent.AgentOrchestrator;
import com.aiagent.ai.llm.LlmModels.ChatMessage;
import com.aiagent.ai.llm.LlmModels.ToolCall;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class OrchestratorUnitTest {

    @SuppressWarnings("unchecked")
    static List<ChatMessage> sanitize(List<ChatMessage> in) throws Exception {
        Method m = AgentOrchestrator.class.getDeclaredMethod("sanitize", List.class);
        m.setAccessible(true);
        return (List<ChatMessage>) m.invoke(null, in);
    }

    @Test
    void dropsToolCallsWithoutResultsAndOrphanToolMessages() throws Exception {
        var call = new ToolCall("c1", "searchDoctors", "{}");
        var out = sanitize(List.of(
                ChatMessage.user("a"),
                ChatMessage.assistant(null, List.of(call)),            // result missing -> dropped
                ChatMessage.user("b"),
                ChatMessage.tool("zzz", "orphan"),                      // orphan -> dropped
                ChatMessage.assistant(null, List.of(new ToolCall("c2", "x", "{}"))),
                ChatMessage.tool("c2", "{\"success\":true}"),
                ChatMessage.assistant("done", List.of())));
        assertThat(out).extracting(ChatMessage::content)
                .containsExactly("a", "b", null, "{\"success\":true}", "done");
    }
}
