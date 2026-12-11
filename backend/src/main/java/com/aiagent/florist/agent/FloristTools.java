package com.aiagent.florist.agent;

import com.aiagent.ai.tools.*;
import com.aiagent.config.AppProperties;
import com.aiagent.florist.dto.FloristDtos.*;
import com.aiagent.florist.entity.DeliverySlot;
import com.aiagent.florist.service.CategoryService;
import com.aiagent.florist.service.FlowerOrderService;
import com.aiagent.florist.service.PricingService;
import com.aiagent.florist.service.ProductService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.LocalDate;
import java.util.*;

import static com.aiagent.ai.tools.Schema.*;

/** Backend tools exposed to the florist agent. Every tool reads or writes the real database through services. */
@Component
public class FloristTools {

    private final ProductService productService;
    private final CategoryService categoryService;
    private final PricingService pricingService;
    private final FlowerOrderService orderService;
    private final ToolBinder binder;
    private final AppProperties props;
    private final Clock clock;
    private final List<AgentTool> tools;

    public FloristTools(ProductService productService, CategoryService categoryService, PricingService pricingService,
                        FlowerOrderService orderService, ToolBinder binder, AppProperties props, Clock clock) {
        this.productService = productService;
        this.categoryService = categoryService;
        this.pricingService = pricingService;
        this.orderService = orderService;
        this.binder = binder;
        this.props = props;
        this.clock = clock;
        this.tools = List.of(listCategories(), searchFlowers(), getFlowerDetails(), recommendFlowers(),
                checkProductAvailability(), calculateOrderTotal(), getDeliveryOptions(), createFlowerOrder(),
                trackFlowerOrder(), cancelFlowerOrder(), listMyOrders());
    }

    public List<AgentTool> all() {
        return tools;
    }

    private static Map<String, Object> cartSchema() {
        return arrayOf("Items in the cart", object()
                .prop("productId", integer("Product id"))
                .prop("quantity", integer("Quantity, at least 1"))
                .required("productId", "quantity").build());
    }

    AgentTool listCategories() {
        return AgentTool.of("listCategories", "List the flower categories sold by the shop.", object().build(),
                (args, ctx) -> ToolResult.ok(Map.of("categories", categoryService.list())));
    }

    AgentTool searchFlowers() {
        return AgentTool.of("searchFlowers",
                "Search active products. All filters are optional: category (name or slug), free-text query, "
                        + "occasion tag and maximum price.",
                object().prop("category", string("Category name or slug, e.g. 'Roses' or 'bouquets'"))
                        .prop("query", string("Free-text search in name/description"))
                        .prop("occasion", string("Occasion, e.g. birthday, anniversary, wedding, sympathy"))
                        .prop("maxPrice", number("Maximum unit price"))
                        .build(),
                (args, ctx) -> {
                    List<ProductDto> products = productService.search(args.optString("category"),
                            args.optString("query"), args.optString("occasion"), args.optDecimal("maxPrice"), true);
                    Map<String, Object> data = new LinkedHashMap<>();
                    data.put("count", products.size());
                    data.put("products", products.stream().map(FloristTools::summary).toList());
                    if (products.isEmpty()) {
                        data.put("availableCategories", categoryService.list().stream().map(CategoryDto::name).toList());
                        return ToolResult.ok(data);
                    }
                    return ToolResult.ok(data, productList(products, null));
                });
    }

    AgentTool getFlowerDetails() {
        return AgentTool.of("getFlowerDetails",
                "Get full details of one product: description, price, bouquet composition, occasions and stock.",
                object().prop("productId", integer("Product id")).required("productId").build(),
                (args, ctx) -> {
                    ProductDto p = productService.get(args.longValue("productId"));
                    return ToolResult.ok(p, productList(List.of(p), null));
                });
    }

    AgentTool recommendFlowers() {
        return AgentTool.of("recommendFlowers",
                "Recommend in-stock products for an occasion within a budget (per item). The result says whether "
                        + "products truly match the occasion or are fallbacks.",
                object().prop("occasion", string("Occasion, e.g. birthday, anniversary, wedding, get well"))
                        .prop("budget", number("Maximum price per item in the shop currency"))
                        .required("occasion").build(),
                (args, ctx) -> {
                    RecommendationDto r = productService.recommend(args.string("occasion"), args.optDecimal("budget"));
                    if (r.products().isEmpty()) {
                        return ToolResult.ok(r);
                    }
                    return ToolResult.ok(Map.of("occasion", String.valueOf(r.occasion()),
                                    "budget", r.budget() == null ? "none" : r.budget(),
                                    "exactOccasionMatch", r.exactOccasionMatch(),
                                    "note", r.note() == null ? "" : r.note(),
                                    "products", r.products().stream().map(FloristTools::summary).toList()),
                            productList(r.products(), r.note()));
                });
    }

    AgentTool checkProductAvailability() {
        return AgentTool.of("checkProductAvailability",
                "Check whether a product is on sale and has enough stock for a quantity.",
                object().prop("productId", integer("Product id"))
                        .prop("quantity", integer("Desired quantity (default 1)"))
                        .required("productId").build(),
                (args, ctx) -> {
                    ProductDto p = productService.get(args.longValue("productId"));
                    int qty = Optional.ofNullable(args.optInt("quantity")).orElse(1);
                    return ToolResult.ok(Map.of("productId", p.id(), "name", p.name(), "price", p.price(),
                            "active", p.active(), "stockAvailable", p.stock(), "requestedQuantity", qty,
                            "available", p.active() && p.stock() >= qty));
                });
    }

    AgentTool calculateOrderTotal() {
        return AgentTool.of("calculateOrderTotal",
                "Price a cart with current prices: line totals, subtotal, delivery fee and total, plus stock issues.",
                object().prop("cart", cartSchema()).required("cart").build(),
                (args, ctx) -> {
                    QuoteDto q = pricingService.quote(cart(args.raw().get("cart")));
                    return ToolResult.ok(q, new UiBlock("order_summary", Map.of("quote", q)));
                });
    }

    AgentTool getDeliveryOptions() {
        return AgentTool.of("getDeliveryOptions",
                "Get valid delivery dates, time slots, delivery fee rules and the cancellation policy.",
                object().build(),
                (args, ctx) -> {
                    LocalDate today = LocalDate.now(clock);
                    var f = props.florist();
                    return ToolResult.ok(Map.of(
                            "earliestDeliveryDate", today.plusDays(1),
                            "latestDeliveryDate", today.plusDays(f.maxDeliveryDaysAhead()),
                            "timeSlots", Arrays.stream(DeliverySlot.values())
                                    .map(s -> Map.of("code", s.name(), "label", s.label())).toList(),
                            "deliveryFee", f.deliveryFee(),
                            "freeDeliveryFromSubtotal", f.freeDeliveryThreshold(),
                            "currency", f.currency(),
                            "cancellationPolicy", "Customers can cancel PENDING or CONFIRMED orders up to "
                                    + f.cancellationCutoffHours() + " hours before the delivery date begins."));
                });
    }

    AgentTool createFlowerOrder() {
        return AgentTool.of("createFlowerOrder",
                "Place a delivery order. Only call after the customer explicitly confirmed items, total, recipient, "
                        + "address, date and slot. Prices and stock are verified by the system. Returns the order ID.",
                object()
                        .prop("customerDetails", object()
                                .prop("fullName", string("Customer's full name"))
                                .prop("phone", string("Customer's phone"))
                                .prop("email", string("Customer's email (optional)"))
                                .required("fullName", "phone").build())
                        .prop("cart", cartSchema())
                        .prop("deliveryDetails", object()
                                .prop("recipientName", string("Recipient's name"))
                                .prop("recipientPhone", string("Recipient's phone"))
                                .prop("line1", string("Street address"))
                                .prop("line2", string("Apartment, suite, etc. (optional)"))
                                .prop("city", string("City"))
                                .prop("state", string("State/region (optional)"))
                                .prop("postalCode", string("Postal code"))
                                .prop("country", string("Country"))
                                .prop("deliveryDate", string("Delivery date YYYY-MM-DD"))
                                .prop("deliverySlot", enumOf("Delivery time slot", "MORNING", "AFTERNOON", "EVENING"))
                                .prop("instructions", string("Delivery instructions (optional)"))
                                .prop("giftMessage", string("Gift card message (optional)"))
                                .required("recipientName", "recipientPhone", "line1", "city", "postalCode",
                                        "country", "deliveryDate", "deliverySlot").build())
                        .required("customerDetails", "cart", "deliveryDetails").build(),
                (args, ctx) -> {
                    CustomerDetails customer = binder.bind(args.object("customerDetails").raw(), CustomerDetails.class);
                    ObjectNode delivery = args.object("deliveryDetails").raw().deepCopy();
                    if (delivery.hasNonNull("deliverySlot")) {
                        delivery.put("deliverySlot", delivery.get("deliverySlot").asText().trim().toUpperCase(Locale.ROOT));
                    }
                    DeliveryDetails deliveryDetails = binder.bind(delivery, DeliveryDetails.class);
                    var req = new CreateOrderRequest(customer, cart(args.raw().get("cart")), deliveryDetails);
                    OrderDto o = orderService.create(ctx.user(), req);
                    return ToolResult.ok(o, new UiBlock("order_confirmation", Map.of("action", "placed", "order", o)));
                });
    }

    AgentTool trackFlowerOrder() {
        return AgentTool.of("trackFlowerOrder",
                "Get the status and details of an order by its ID (only the current user's orders are visible).",
                object().prop("orderId", string("Order ID, e.g. FLW-7KQ2M9XD")).required("orderId").build(),
                (args, ctx) -> {
                    OrderDto o = orderService.track(ctx.user(), args.string("orderId"));
                    return ToolResult.ok(o, new UiBlock("order_confirmation", Map.of("action", "details", "order", o)));
                });
    }

    AgentTool cancelFlowerOrder() {
        return AgentTool.of("cancelFlowerOrder",
                "Cancel an order if the business rules allow it. Confirm with the customer first.",
                object().prop("orderId", string("Order ID, e.g. FLW-7KQ2M9XD")).required("orderId").build(),
                (args, ctx) -> {
                    OrderDto o = orderService.cancel(ctx.user(), args.string("orderId"));
                    return ToolResult.ok(o, new UiBlock("order_confirmation", Map.of("action", "cancelled", "order", o)));
                });
    }

    AgentTool listMyOrders() {
        return AgentTool.of("listMyOrders", "List the current user's 10 most recent orders.", object().build(),
                (args, ctx) -> {
                    var orders = orderService.recentForUser(ctx.user().id(), 10);
                    if (orders.isEmpty()) {
                        return ToolResult.ok(Map.of("count", 0, "orders", List.of()));
                    }
                    return ToolResult.ok(Map.of("count", orders.size(), "orders", orders),
                            new UiBlock("order_list", Map.of("orders", orders)));
                });
    }

    private List<CartItem> cart(JsonNode node) {
        if (node == null || !node.isArray() || node.isEmpty()) {
            throw new ToolArgumentException("'cart' must be a non-empty array of {productId, quantity}");
        }
        List<CartItem> items = new ArrayList<>();
        for (JsonNode n : node) {
            CartItem item = binder.bind(n, CartItem.class);
            items.add(item);
        }
        return items;
    }

    private static Map<String, Object> summary(ProductDto p) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", p.id());
        m.put("name", p.name());
        m.put("category", p.categoryName());
        m.put("price", p.price());
        m.put("bouquet", p.bouquet());
        m.put("occasions", p.occasions());
        m.put("inStock", p.inStock());
        m.put("stock", p.stock());
        return m;
    }

    private UiBlock productList(List<ProductDto> products, String note) {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("products", products);
        data.put("currency", props.florist().currency());
        if (note != null) {
            data.put("note", note);
        }
        return new UiBlock("product_list", data);
    }
}
