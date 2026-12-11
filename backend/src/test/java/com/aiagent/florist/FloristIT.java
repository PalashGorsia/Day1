package com.aiagent.florist;

import com.aiagent.support.IntegrationTest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;

import static org.hamcrest.Matchers.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class FloristIT extends IntegrationTest {

    String staff;
    String customer;
    long categoryId;
    long roseId;   // 45.00, stock 3, birthday/romance
    long lilyId;   // 30.00, stock 10, sympathy
    String suffix;

    @BeforeEach
    void setUp() throws Exception {
        staff = registerWithRole("STAFF");
        customer = registerCustomer();
        suffix = String.valueOf(System.nanoTime());
        categoryId = body(mvc.perform(post("/api/florist/categories").header("Authorization", staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(toJson(Map.of("name", "Cat " + suffix, "description", "Test category"))))
                .andExpect(status().isCreated())).get("id").asLong();
        roseId = createProduct("Roses " + suffix, "45.00", 3, List.of("Birthday", "Romantic"));
        lilyId = createProduct("Lilies " + suffix, "30.00", 10, List.of("funeral"));
    }

    long createProduct(String name, String price, int stock, List<String> occasions) throws Exception {
        return body(mvc.perform(post("/api/florist/products").header("Authorization", staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(toJson(Map.of("categoryId", categoryId, "name", name, "price", price, "stock", stock,
                                "bouquet", true, "bouquetDetails", "12 stems", "occasions", occasions))))
                .andExpect(status().isCreated())).get("id").asLong();
    }

    String orderJson(LocalDate date, List<Map<String, Object>> items) throws Exception {
        return toJson(Map.of(
                "customer", Map.of("fullName", "Carl Customer", "phone", "+1 555 0123", "email", "carl@example.com"),
                "items", items,
                "delivery", Map.of("recipientName", "Rita Recipient", "recipientPhone", "+1 555 0456",
                        "line1", "1 Main St", "city", "Springfield", "postalCode", "12345", "country", "US",
                        "deliveryDate", date.toString(), "deliverySlot", "MORNING", "giftMessage", "Happy birthday!")));
    }

    int stockOf(long productId) throws Exception {
        return body(mvc.perform(get("/api/florist/products/" + productId).header("Authorization", customer)))
                .get("stock").asInt();
    }

    @Test
    void customersCannotManageCatalog() throws Exception {
        mvc.perform(post("/api/florist/categories").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON).content(toJson(Map.of("name", "Nope"))))
                .andExpect(status().isForbidden());
        mvc.perform(put("/api/florist/products/" + roseId + "/stock").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON).content(toJson(Map.of("quantityAvailable", 99))))
                .andExpect(status().isForbidden());
    }

    @Test
    void searchAndRecommend() throws Exception {
        mvc.perform(get("/api/florist/products").param("category", "cat-" + suffix).header("Authorization", customer))
                .andExpect(jsonPath("$", hasSize(2)));
        mvc.perform(get("/api/florist/products").param("occasion", "romance").param("q", suffix)
                        .header("Authorization", customer))
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].occasions", hasItems("birthday", "romance")));
        mvc.perform(get("/api/florist/products/recommendations").param("occasion", "Bday").param("budget", "50")
                        .header("Authorization", customer))
                .andExpect(jsonPath("$.occasion").value("birthday"))
                .andExpect(jsonPath("$.exactOccasionMatch").value(true))
                .andExpect(jsonPath("$.products[*].price", everyItem(lessThanOrEqualTo(50.0))));
    }

    @Test
    void quoteUsesDatabasePricesAndDeliveryFee() throws Exception {
        mvc.perform(post("/api/florist/orders/quote").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(toJson(Map.of("items", List.of(Map.of("productId", lilyId, "quantity", 1))))))
                .andExpect(jsonPath("$.subtotal").value(30.00))
                .andExpect(jsonPath("$.deliveryFee").value(7.99))
                .andExpect(jsonPath("$.total").value(37.99))
                .andExpect(jsonPath("$.allAvailable").value(true));
        mvc.perform(post("/api/florist/orders/quote").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(toJson(Map.of("items", List.of(Map.of("productId", roseId, "quantity", 2),
                                Map.of("productId", roseId, "quantity", 2))))))
                .andExpect(jsonPath("$.lines", hasSize(1)))
                .andExpect(jsonPath("$.lines[0].quantity").value(4))
                .andExpect(jsonPath("$.deliveryFee").value(0.0))
                .andExpect(jsonPath("$.allAvailable").value(false))
                .andExpect(jsonPath("$.issues[0]", containsString("Only 3")));
    }

    @Test
    void orderLifecycleWithInventory() throws Exception {
        LocalDate inFiveDays = LocalDate.now(ZoneOffset.UTC).plusDays(5);
        var created = mvc.perform(post("/api/florist/orders").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(orderJson(inFiveDays, List.of(Map.of("productId", roseId, "quantity", 2),
                                Map.of("productId", lilyId, "quantity", 1)))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.orderCode", startsWith("FLW-")))
                .andExpect(jsonPath("$.status").value("PENDING"))
                .andExpect(jsonPath("$.subtotal").value(120.00))
                .andExpect(jsonPath("$.deliveryFee").value(0.0))
                .andExpect(jsonPath("$.total").value(120.00))
                .andExpect(jsonPath("$.cancellable").value(true))
                .andExpect(jsonPath("$.items", hasSize(2)));
        String code = body(created).get("orderCode").asText();
        org.assertj.core.api.Assertions.assertThat(stockOf(roseId)).isEqualTo(1);

        // insufficient stock: rejected and nothing is decremented
        mvc.perform(post("/api/florist/orders").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(orderJson(inFiveDays, List.of(Map.of("productId", lilyId, "quantity", 1),
                                Map.of("productId", roseId, "quantity", 2)))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message", containsString("Only 1")));
        org.assertj.core.api.Assertions.assertThat(stockOf(lilyId)).isEqualTo(9);

        // privacy
        mvc.perform(get("/api/florist/orders/" + code).header("Authorization", registerCustomer()))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/florist/orders/" + code).header("Authorization", staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.deliveryAddress.city").value("Springfield"));
        mvc.perform(get("/api/florist/orders").header("Authorization", customer))
                .andExpect(jsonPath("$.totalElements").value(1));

        // product with order history is deactivated, not deleted
        mvc.perform(delete("/api/florist/products/" + lilyId).header("Authorization", staff))
                .andExpect(jsonPath("$.deactivated").value(true));

        // invalid transition, then cancel restores stock
        mvc.perform(patch("/api/florist/orders/" + code + "/status").header("Authorization", staff)
                        .contentType(MediaType.APPLICATION_JSON).content(toJson(Map.of("status", "DELIVERED"))))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/florist/orders/" + code + "/cancel").header("Authorization", customer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CANCELLED"));
        org.assertj.core.api.Assertions.assertThat(stockOf(roseId)).isEqualTo(3);
        mvc.perform(post("/api/florist/orders/" + code + "/cancel").header("Authorization", customer))
                .andExpect(status().isBadRequest());
    }

    @Test
    void deliveryDateAndCancellationCutoffRules() throws Exception {
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        mvc.perform(post("/api/florist/orders").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(orderJson(today, List.of(Map.of("productId", lilyId, "quantity", 1)))))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/florist/orders").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(orderJson(today.plusDays(45), List.of(Map.of("productId", lilyId, "quantity", 1)))))
                .andExpect(status().isBadRequest());

        // delivery tomorrow is inside the 24h cutoff: customer cannot cancel, staff can
        String code = body(mvc.perform(post("/api/florist/orders").header("Authorization", customer)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(orderJson(today.plusDays(1), List.of(Map.of("productId", lilyId, "quantity", 1)))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.cancellable").value(false))).get("orderCode").asText();
        mvc.perform(post("/api/florist/orders/" + code + "/cancel").header("Authorization", customer))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message", containsString("24 hours")));
        mvc.perform(post("/api/florist/orders/" + code + "/cancel").header("Authorization", staff))
                .andExpect(status().isOk());
    }

    @Test
    void imageUploadValidatesContent() throws Exception {
        byte[] png = {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0};
        mvc.perform(multipart("/api/florist/products/" + roseId + "/image")
                        .file(new MockMultipartFile("file", "a.png", "image/png", png)).header("Authorization", staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.imageUrl", startsWith("/uploads/products/")));
        mvc.perform(multipart("/api/florist/products/" + roseId + "/image")
                        .file(new MockMultipartFile("file", "a.png", "image/png", "not an image".getBytes()))
                        .header("Authorization", staff))
                .andExpect(status().isBadRequest());
    }
}
