package com.aiagent.florist.dto;

import com.aiagent.dto.AuthDtos;
import com.aiagent.florist.entity.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;

public final class FloristDtos {
    private FloristDtos() {
    }

    // ---------- Catalog ----------
    public record CategoryRequest(@NotBlank @Size(max = 80) String name, @Size(max = 500) String description) {
    }

    public record CategoryDto(Long id, String name, String slug, String description) {
        public static CategoryDto from(FlowerCategory c) {
            return new CategoryDto(c.getId(), c.getName(), c.getSlug(), c.getDescription());
        }
    }

    public record ProductRequest(
            @NotNull Long categoryId,
            @NotBlank @Size(max = 150) String name,
            @Size(max = 4000) String description,
            @NotNull @DecimalMin(value = "0.01") @Digits(integer = 8, fraction = 2) BigDecimal price,
            @Size(max = 500) String imageUrl,
            Boolean bouquet,
            @Size(max = 2000) String bouquetDetails,
            Boolean active,
            Set<@NotBlank @Size(max = 40) String> occasions,
            @Min(0) Integer stock,
            @Min(0) Integer reorderLevel) {
    }

    public record StockUpdateRequest(@NotNull @Min(0) Integer quantityAvailable, @Min(0) Integer reorderLevel) {
    }

    public record ProductDto(Long id, String name, String description, Long categoryId, String categoryName,
                             BigDecimal price, String imageUrl, boolean bouquet, String bouquetDetails,
                             Set<String> occasions, int stock, int reorderLevel, boolean inStock, boolean active) {
        public static ProductDto from(FlowerProduct p) {
            FlowerInventory inv = p.getInventory();
            int stock = inv == null ? 0 : inv.getQuantityAvailable();
            return new ProductDto(p.getId(), p.getName(), p.getDescription(), p.getCategory().getId(),
                    p.getCategory().getName(), p.getPrice(), p.getImageUrl(), p.isBouquet(), p.getBouquetDetails(),
                    Set.copyOf(p.getOccasions()), stock, inv == null ? 0 : inv.getReorderLevel(),
                    stock > 0 && p.isActive(), p.isActive());
        }
    }

    public record RecommendationDto(String occasion, BigDecimal budget, boolean exactOccasionMatch,
                                    List<ProductDto> products, String note) {
    }

    // ---------- Cart & pricing ----------
    public record CartItem(@NotNull Long productId, @NotNull @Min(1) @Max(50) Integer quantity) {
    }

    public record QuoteRequest(@NotEmpty @Size(max = 20) List<@Valid CartItem> items) {
    }

    public record QuoteLine(Long productId, String productName, String imageUrl, BigDecimal unitPrice, int quantity,
                            BigDecimal lineTotal, int stockAvailable, boolean available) {
    }

    public record QuoteDto(List<QuoteLine> lines, BigDecimal subtotal, BigDecimal deliveryFee, BigDecimal total,
                           String currency, BigDecimal freeDeliveryThreshold, boolean allAvailable,
                           List<String> issues) {
    }

    // ---------- Orders ----------
    public record CustomerDetails(
            @NotBlank @Size(min = 2, max = 120) String fullName,
            @NotBlank @Pattern(regexp = AuthDtos.PHONE_RULE, message = "Invalid phone number") String phone,
            @Email @Size(max = 255) String email) {
    }

    public record DeliveryDetails(
            @NotBlank @Size(max = 120) String recipientName,
            @NotBlank @Pattern(regexp = AuthDtos.PHONE_RULE, message = "Invalid phone number") String recipientPhone,
            @NotBlank @Size(max = 200) String line1,
            @Size(max = 200) String line2,
            @NotBlank @Size(max = 100) String city,
            @Size(max = 100) String state,
            @NotBlank @Size(max = 20) String postalCode,
            @NotBlank @Size(max = 60) String country,
            @NotNull LocalDate deliveryDate,
            @NotNull DeliverySlot deliverySlot,
            @Size(max = 500) String instructions,
            @Size(max = 500) String giftMessage) {
    }

    public record CreateOrderRequest(@NotNull @Valid CustomerDetails customer,
                                     @NotEmpty @Size(max = 20) List<@Valid CartItem> items,
                                     @NotNull @Valid DeliveryDetails delivery) {
    }

    public record OrderStatusUpdateRequest(@NotNull OrderStatus status) {
    }

    public record OrderItemDto(Long productId, String productName, BigDecimal unitPrice, int quantity,
                               BigDecimal lineTotal) {
        public static OrderItemDto from(FlowerOrderItem i) {
            return new OrderItemDto(i.getProduct().getId(), i.getProductName(), i.getUnitPrice(), i.getQuantity(),
                    i.getLineTotal());
        }
    }

    public record AddressDto(String recipientName, String recipientPhone, String line1, String line2, String city,
                             String state, String postalCode, String country, String instructions) {
        public static AddressDto from(DeliveryAddress a) {
            return new AddressDto(a.getRecipientName(), a.getRecipientPhone(), a.getLine1(), a.getLine2(),
                    a.getCity(), a.getState(), a.getPostalCode(), a.getCountry(), a.getInstructions());
        }
    }

    public record OrderDto(Long id, String orderCode, OrderStatus status, String customerName, String customerPhone,
                           String customerEmail, AddressDto deliveryAddress, LocalDate deliveryDate,
                           DeliverySlot deliverySlot, String deliveryWindow, String giftMessage,
                           List<OrderItemDto> items, BigDecimal subtotal, BigDecimal deliveryFee, BigDecimal total,
                           String currency, boolean cancellable, Instant createdAt, Instant cancelledAt) {
    }

    public record OrderSummaryDto(Long id, String orderCode, OrderStatus status, String customerName,
                                  String recipientName, String city, LocalDate deliveryDate, DeliverySlot deliverySlot,
                                  BigDecimal total, String currency, Instant createdAt) {
        public static OrderSummaryDto from(FlowerOrder o) {
            return new OrderSummaryDto(o.getId(), o.getOrderCode(), o.getStatus(), o.getCustomer().getFullName(),
                    o.getDeliveryAddress().getRecipientName(), o.getDeliveryAddress().getCity(), o.getDeliveryDate(),
                    o.getDeliverySlot(), o.getTotal(), o.getCurrency(), o.getCreatedAt());
        }
    }

    public record FloristStatsDto(long products, long lowStockProducts, long openOrders, long ordersLast24h) {
    }
}
