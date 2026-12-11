package com.aiagent.ai;

import com.aiagent.ai.llm.LlmModels.*;
import com.aiagent.ai.llm.OpenAiChatClient;
import com.aiagent.ai.tools.Schema;
import com.aiagent.config.AppProperties;
import com.aiagent.exception.AiUnavailableException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Exercises the real HTTP client against a local fake of the OpenAI Chat Completions endpoint. */
class OpenAiChatClientTest {

    HttpServer server;
    final AtomicReference<String> lastBody = new AtomicReference<>();
    final AtomicReference<String> lastAuth = new AtomicReference<>();
    volatile int status = 200;
    volatile String contentType = "application/json";
    final AtomicReference<String> lastContentLength = new AtomicReference<>();
    volatile String responseJson;
    final ObjectMapper mapper = new ObjectMapper();

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", ex -> {
            lastBody.set(new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            lastAuth.set(ex.getRequestHeaders().getFirst("Authorization"));
            lastContentLength.set(ex.getRequestHeaders().getFirst("Content-Length"));
            byte[] out = responseJson.getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", contentType);
            ex.sendResponseHeaders(status, out.length);
            ex.getResponseBody().write(out);
            ex.close();
        });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    OpenAiChatClient client(String key) {
        return client(key, "gpt-test", false);
    }

    OpenAiChatClient client(String key, String model, boolean freeOnly) {
        var ai = new AppProperties.Ai(new AppProperties.Ai.OpenAi(key,
                "http://127.0.0.1:" + server.getAddress().getPort() + "/v1", model, 0.2, 5, freeOnly), 8, 40, "UTC");
        return new OpenAiChatClient(new AppProperties(null, null, null, ai, null, null), mapper);
    }

    LlmRequest request() {
        return new LlmRequest(List.of(
                ChatMessage.system("sys"),
                ChatMessage.user("hi"),
                ChatMessage.assistant(null, List.of(new ToolCall("call_1", "searchDoctors", "{\"specialization\":\"x\"}"))),
                ChatMessage.tool("call_1", "{\"success\":true}")),
                List.of(new ToolSpec("searchDoctors", "Search", Schema.object()
                        .prop("specialization", Schema.string("s")).build())));
    }

    @Test
    void sendsToolsAndParsesToolCalls() throws Exception {
        responseJson = """
                {"choices":[{"finish_reason":"tool_calls","message":{"role":"assistant","content":null,
                 "tool_calls":[{"id":"call_2","type":"function","function":{"name":"checkAvailableSlots",
                 "arguments":"{\\"doctorId\\":1,\\"date\\":\\"2026-12-14\\"}"}}]}}],
                 "usage":{"prompt_tokens":12,"completion_tokens":5}}""";
        LlmResponse r = client("sk-test").chat(request());

        assertThat(r.hasToolCalls()).isTrue();
        assertThat(r.toolCalls().get(0).name()).isEqualTo("checkAvailableSlots");
        assertThat(r.toolCalls().get(0).argumentsJson()).contains("2026-12-14");
        assertThat(r.usage().promptTokens()).isEqualTo(12);

        assertThat(lastAuth.get()).isEqualTo("Bearer sk-test");
        JsonNode sent = mapper.readTree(lastBody.get());
        assertThat(sent.get("model").asText()).isEqualTo("gpt-test");
        assertThat(sent.at("/tools/0/function/name").asText()).isEqualTo("searchDoctors");
        assertThat(sent.at("/tools/0/function/parameters/type").asText()).isEqualTo("object");
        assertThat(sent.at("/messages/2/tool_calls/0/function/arguments").asText()).contains("specialization");
        assertThat(sent.at("/messages/2/content").isNull()).isTrue();
        assertThat(sent.at("/messages/3/role").asText()).isEqualTo("tool");
        assertThat(sent.at("/messages/3/tool_call_id").asText()).isEqualTo("call_1");
    }

    @Test
    void sendsContentLengthAndToleratesNonJsonContentType() {
        contentType = "application/octet-stream";
        responseJson = "{\"choices\":[{\"finish_reason\":\"stop\",\"message\":{\"role\":\"assistant\",\"content\":\"ok\"}}]}";
        assertThat(client("sk-test").chat(request()).content()).isEqualTo("ok");
        assertThat(lastContentLength.get()).isNotNull();
    }

    @Test
    void invalidResponseBodyBecomesAiUnavailable() {
        responseJson = "<html>bad gateway</html>";
        assertThatThrownBy(() -> client("sk-test").chat(request()))
                .isInstanceOf(AiUnavailableException.class).hasMessageContaining("invalid response");
    }

    @Test
    void parsesPlainText() {
        responseJson = "{\"choices\":[{\"finish_reason\":\"stop\",\"message\":{\"role\":\"assistant\",\"content\":\"Hello!\"}}]}";
        LlmResponse r = client("sk-test").chat(request());
        assertThat(r.hasToolCalls()).isFalse();
        assertThat(r.content()).isEqualTo("Hello!");
    }

    @Test
    void mapsProviderErrorsWithoutLeakingDetails() {
        status = 401;
        responseJson = "{\"error\":{\"message\":\"Incorrect API key provided: sk-***\"}}";
        assertThatThrownBy(() -> client("sk-bad").chat(request()))
                .isInstanceOf(AiUnavailableException.class)
                .hasMessageContaining("OPENAI_API_KEY")
                .hasMessageNotContaining("sk-");
        status = 429;
        assertThatThrownBy(() -> client("sk-test").chat(request())).hasMessageContaining("busy");
    }

    @Test
    void freeOnlyModeNeverCallsPaidModel() {
        responseJson = "{\"choices\":[{\"message\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}";
        assertThatThrownBy(() -> client("k", "meta/muse-ember", true).chat(request()))
                .isInstanceOf(AiUnavailableException.class);
        assertThat(lastBody.get()).isNull();

        assertThat(client("k", "meta/muse-ember-1.1:free", true).chat(request()).content()).isEqualTo("ok");
        assertThat(lastBody.get()).contains("\"model\":\"meta/muse-ember-1.1:free\"");
    }

    @Test
    void refusesWhenNotConfigured() {
        assertThat(client("").isConfigured()).isFalse();
        assertThatThrownBy(() -> client("").chat(request())).isInstanceOf(AiUnavailableException.class);
    }
}
