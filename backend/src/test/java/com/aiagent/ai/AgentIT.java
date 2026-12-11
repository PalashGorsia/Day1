package com.aiagent.ai;

import com.aiagent.ai.llm.LlmModels.ChatMessage;
import com.aiagent.ai.llm.LlmModels.Role;
import com.aiagent.ai.llm.LlmModels.ToolSpec;
import com.aiagent.support.IntegrationTest;
import com.aiagent.support.ScriptedLlmClient;
import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.TemporalAdjusters;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class AgentIT extends IntegrationTest {

    @Autowired
    ScriptedLlmClient llm;

    String staff;
    String customer;
    long doctorId;
    LocalDate tuesday = LocalDate.now(ZoneOffset.UTC).with(TemporalAdjusters.next(DayOfWeek.TUESDAY));

    @BeforeEach
    void setUp() throws Exception {
        llm.reset();
        staff = registerWithRole("STAFF");
        customer = registerCustomer();
        doctorId = body(mvc.perform(post("/api/clinic/doctors").header("Authorization", staff)
                .contentType(MediaType.APPLICATION_JSON)
                .content(toJson(Map.of("fullName", "Dr. Agent " + System.nanoTime(), "specialization",
                        "Neurology-" + System.nanoTime(), "experienceYears", 7, "consultationFee", 90,
                        "availability", List.of(Map.of("dayOfWeek", 2, "startTime", "14:00", "endTime", "16:00",
                                "slotMinutes", 30))))))).get("id").asLong();
    }

    JsonNode chat(String agent, Long conversationId, String message, int expectedStatus) throws Exception {
        var payload = new java.util.HashMap<String, Object>();
        payload.put("message", message);
        if (conversationId != null) {
            payload.put("conversationId", conversationId);
        }
        return body(mvc.perform(post("/api/agents/" + agent + "/chat").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON).content(toJson(payload)))
                .andExpect(status().is(expectedStatus)));
    }

    @Test
    void agentsAreListedWithSeparateToolSets() throws Exception {
        var res = body(mvc.perform(get("/api/agents").header("Authorization", customer)).andExpect(status().isOk()));
        assertThat(res).hasSize(2);
        for (JsonNode a : res) {
            List<String> tools = json.convertValue(a.get("tools"), List.class);
            if (a.get("type").asText().equals("CLINIC")) {
                assertThat(tools).contains("searchDoctors", "getDoctorDetails", "checkAvailableSlots",
                        "bookAppointment", "rescheduleAppointment", "cancelAppointment", "getAppointmentDetails")
                        .doesNotContain("createFlowerOrder");
            } else {
                assertThat(tools).contains("searchFlowers", "getFlowerDetails", "recommendFlowers",
                        "checkProductAvailability", "calculateOrderTotal", "createFlowerOrder", "trackFlowerOrder",
                        "cancelFlowerOrder").doesNotContain("bookAppointment");
            }
        }
    }

    @Test
    void clinicAgentBooksThroughToolsAndKeepsContext() throws Exception {
        // Turn 1: look up slots
        llm.thenCall("checkAvailableSlots", "{\"doctorId\": " + doctorId + ", \"date\": \"" + tuesday + "\"}")
                .thenText("Dr. Agent has slots at 14:00, 14:30, 15:00 and 15:30.");
        JsonNode r1 = chat("clinic", null, "Can I see the neurologist next Tuesday?", 200);
        long conversationId = r1.get("conversationId").asLong();
        assertThat(r1.at("/reply/content").asText()).contains("14:30");
        assertThat(r1.at("/reply/uiBlocks/0/type").asText()).isEqualTo("slot_picker");
        assertThat(r1.at("/reply/uiBlocks/0/data/days/0/slots")).hasSize(4);

        // The model received the real tool result, plus a system prompt with today's date
        List<ChatMessage> second = llm.requests.get(1).messages();
        assertThat(second.get(0).role()).isEqualTo(Role.SYSTEM);
        assertThat(second.get(0).content()).contains("Today is " + LocalDate.now(ZoneOffset.UTC));
        ChatMessage toolMsg = second.get(second.size() - 1);
        assertThat(toolMsg.role()).isEqualTo(Role.TOOL);
        assertThat(toolMsg.content()).contains("\"success\":true").contains("14:30");
        assertThat(llm.requests.get(0).tools()).extracting(ToolSpec::name).doesNotContain("createFlowerOrder");

        // Turn 2: book; history from turn 1 (incl. the tool exchange) is sent back to the model
        llm.thenCall("bookAppointment", "{\"patientDetails\": {\"fullName\": \"Pat Smith\", \"phone\": \"+1 555 0177\"},"
                        + " \"doctorId\": " + doctorId + ", \"date\": \"" + tuesday + "\", \"time\": \"14:30\","
                        + " \"reason\": \"Headaches\"}")
                .then(req -> {
                    String result = req.messages().get(req.messages().size() - 1).content();
                    String code = result.replaceAll("(?s).*\"appointmentCode\":\"(APT-[A-Z0-9]+)\".*", "$1");
                    return ScriptedLlmClient.text("You're booked! Your appointment ID is " + code + ".");
                });
        JsonNode r2 = chat("clinic", conversationId, "Yes, book 14:30 for Pat Smith, +1 555 0177", 200);
        assertThat(llm.requests.get(2).messages()).extracting(ChatMessage::role)
                .containsSubsequence(Role.USER, Role.ASSISTANT, Role.TOOL, Role.ASSISTANT, Role.USER);
        JsonNode block = r2.at("/reply/uiBlocks/0");
        assertThat(block.get("type").asText()).isEqualTo("appointment_confirmation");
        assertThat(block.at("/data/action").asText()).isEqualTo("booked");
        String code = block.at("/data/appointment/appointmentCode").asText();
        assertThat(r2.at("/reply/content").asText()).contains(code);
        assertThat(jdbc.queryForObject("select status from appointments where appointment_code = ?", String.class, code))
                .isEqualTo("BOOKED");

        // Conversation history shows user/assistant turns only, tool traffic stays internal
        mvc.perform(get("/api/conversations/" + conversationId).header("Authorization", customer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.messages", hasSize(4)))
                .andExpect(jsonPath("$.messages[*].role", contains("user", "assistant", "user", "assistant")));
        mvc.perform(get("/api/conversations/" + conversationId).header("Authorization", registerCustomer()))
                .andExpect(status().isNotFound());
    }

    @Test
    void failedToolCallIsReportedToModelAndNoConfirmationIsShown() throws Exception {
        llm.thenCall("bookAppointment", "{\"patientDetails\": {\"fullName\": \"Pat\", \"phone\": \"+1 555 0177\"},"
                        + " \"doctorId\": " + doctorId + ", \"date\": \"" + tuesday + "\", \"time\": \"14:15\"}")
                .thenText("Sorry, 14:15 isn't available.");
        JsonNode r = chat("clinic", null, "Book 14:15 please", 200);
        assertThat(r.at("/reply/uiBlocks").isMissingNode() || r.at("/reply/uiBlocks").isNull()).isTrue();
        String toolResult = llm.lastRequest().messages().get(llm.lastRequest().messages().size() - 1).content();
        assertThat(toolResult).contains("\"success\":false").contains("not available");
        assertThat(jdbc.queryForObject("select count(*) from appointments where doctor_id = ?", Long.class, doctorId))
                .isZero();
    }

    @Test
    void malformedArgumentsAndUnknownToolsAreRecoverable() throws Exception {
        llm.thenCall("bookAppointment", "{\"doctorId\": \"abc\"}")
                .thenCall("createFlowerOrder", "{}")
                .thenCall("getDoctorDetails", "not json")
                .thenText("Let me ask for the missing details.");
        chat("clinic", null, "book something", 200);
        var msgs = llm.lastRequest().messages();
        assertThat(msgs.get(msgs.size() - 5).content()).contains("Invalid arguments");
        assertThat(msgs.get(msgs.size() - 3).content()).contains("Unknown tool");
        assertThat(msgs.get(msgs.size() - 1).content()).contains("not valid JSON");
    }

    @Test
    void conversationsCannotCrossAgents() throws Exception {
        llm.thenText("Hello from the clinic");
        long clinicConversation = chat("clinic", null, "hi", 200).get("conversationId").asLong();
        JsonNode err = chat("florist", clinicConversation, "hi again", 400);
        assertThat(err.get("message").asText()).contains("CLINIC");
        chat("unknown-agent", null, "hi", 404);
    }

    @Test
    void floristAgentPlacesRealOrder() throws Exception {
        long categoryId = body(mvc.perform(post("/api/florist/categories").header("Authorization", staff)
                .contentType(MediaType.APPLICATION_JSON)
                .content(toJson(Map.of("name", "AgentCat " + System.nanoTime()))))).get("id").asLong();
        long productId = body(mvc.perform(post("/api/florist/products").header("Authorization", staff)
                .contentType(MediaType.APPLICATION_JSON)
                .content(toJson(Map.of("categoryId", categoryId, "name", "Agent Tulips " + System.nanoTime(),
                        "price", "25.00", "stock", 5, "occasions", List.of("birthday")))))).get("id").asLong();
        LocalDate delivery = LocalDate.now(ZoneOffset.UTC).plusDays(3);

        llm.thenCall("calculateOrderTotal", "{\"cart\": [{\"productId\": " + productId + ", \"quantity\": 2}]}")
                .thenCall("createFlowerOrder", "{\"customerDetails\": {\"fullName\": \"Ann Buyer\", \"phone\": \"+1 555 0111\"},"
                        + "\"cart\": [{\"productId\": " + productId + ", \"quantity\": 2}],"
                        + "\"deliveryDetails\": {\"recipientName\": \"Bob\", \"recipientPhone\": \"+1 555 0222\","
                        + "\"line1\": \"9 Elm St\", \"city\": \"Austin\", \"postalCode\": \"73301\", \"country\": \"US\","
                        + "\"deliveryDate\": \"" + delivery + "\", \"deliverySlot\": \"afternoon\"}}")
                .thenText("Your order is placed.");
        JsonNode r = chat("florist", null, "Yes, place the order", 200);
        JsonNode blocks = r.at("/reply/uiBlocks");
        assertThat(blocks).hasSize(2);
        assertThat(blocks.get(0).get("type").asText()).isEqualTo("order_summary");
        assertThat(blocks.at("/0/data/quote/total").decimalValue()).isEqualByComparingTo("57.99");
        assertThat(blocks.get(1).get("type").asText()).isEqualTo("order_confirmation");
        assertThat(blocks.at("/1/data/order/deliverySlot").asText()).isEqualTo("AFTERNOON");
        String code = blocks.at("/1/data/order/orderCode").asText();
        assertThat(jdbc.queryForObject("select total from flower_orders where order_code = ?",
                java.math.BigDecimal.class, code)).isEqualByComparingTo("57.99");
        assertThat(jdbc.queryForObject("select quantity_available from flower_inventory where product_id = ?",
                Integer.class, productId)).isEqualTo(3);
    }

    @Test
    void providerFailuresAreSurfacedCleanly() throws Exception {
        llm.configured = false;
        JsonNode r = chat("clinic", null, "hello", 503);
        assertThat(r.get("code").asText()).isEqualTo("AI_UNAVAILABLE");

        // failure before any tool ran: error returned, user message rolled back (no orphan conversation)
        llm.configured = true;
        long before = jdbc.queryForObject("select count(*) from conversations", Long.class);
        llm.thenFail();
        chat("clinic", null, "hello", 503);
        assertThat(jdbc.queryForObject("select count(*) from conversations", Long.class)).isEqualTo(before);

        // unexpected client error is also rolled back and reported as AI_UNAVAILABLE, not a 500
        llm.then(req -> {
            throw new IllegalStateException("boom");
        });
        assertThat(chat("clinic", null, "hello", 503).get("code").asText()).isEqualTo("AI_UNAVAILABLE");
        assertThat(jdbc.queryForObject("select count(*) from conversations", Long.class)).isEqualTo(before);

        // failure after a booking succeeded: the real confirmation is still returned
        llm.thenCall("bookAppointment", "{\"patientDetails\": {\"fullName\": \"Late Fail\", \"phone\": \"+1 555 0178\"},"
                + " \"doctorId\": " + doctorId + ", \"date\": \"" + tuesday + "\", \"time\": \"15:30\"}").thenFail();
        JsonNode r2 = chat("clinic", null, "book 15:30", 200);
        assertThat(r2.at("/reply/uiBlocks/0/data/action").asText()).isEqualTo("booked");
        assertThat(r2.at("/reply/content").asText()).contains("trouble");
    }
}
