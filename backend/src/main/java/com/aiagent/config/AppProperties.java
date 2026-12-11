package com.aiagent.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.math.BigDecimal;
import java.util.List;

@ConfigurationProperties(prefix = "app")
public record AppProperties(Security security, Cors cors, Seed seed, Ai ai, Clinic clinic, Florist florist) {

    public record Security(String jwtSecret, long jwtExpirationMinutes) {
    }

    public record Cors(List<String> allowedOrigins) {
    }

    public record Seed(boolean enabled) {
    }

    public record Ai(OpenAi openai, int maxToolIterations, int historyWindow, String timezone) {
        public record OpenAi(String apiKey, String baseUrl, String model, Double temperature, int timeoutSeconds,
                             boolean freeModelsOnly) {
            /** OpenRouter marks zero-cost model variants with a ":free" suffix. */
            public boolean modelIsFree() {
                return model != null && model.endsWith(":free");
            }

            public boolean configured() {
                return apiKey != null && !apiKey.isBlank();
            }
        }
    }

    public record Clinic(String name, int bookingWindowDays) {
    }

    public record Florist(String name, BigDecimal deliveryFee, BigDecimal freeDeliveryThreshold, int maxDeliveryDaysAhead,
                          int cancellationCutoffHours, String currency) {
    }
}
