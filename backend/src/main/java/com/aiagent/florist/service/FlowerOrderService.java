package com.aiagent.florist.service;

import com.aiagent.config.AppProperties;
import com.aiagent.dto.PageResponse;
import com.aiagent.exception.BadRequestException;
import com.aiagent.exception.ConflictException;
import com.aiagent.exception.NotFoundException;
import com.aiagent.florist.dto.FloristDtos.*;
import com.aiagent.florist.entity.*;
import com.aiagent.florist.repository.*;
import com.aiagent.repository.UserRepository;
import com.aiagent.security.AppUserPrincipal;
import com.aiagent.service.ReferenceCodeGenerator;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.*;
import java.util.*;

@Service
@RequiredArgsConstructor
public class FlowerOrderService {

    private final FlowerOrderRepository orderRepository;
    private final FlowerProductRepository productRepository;
    private final FlowerInventoryRepository inventoryRepository;
    private final CustomerRepository customerRepository;
    private final UserRepository userRepository;
    private final PricingService pricingService;
    private final ReferenceCodeGenerator codeGenerator;
    private final AppProperties props;
    private final Clock clock;

    @Transactional
    public OrderDto create(AppUserPrincipal actor, CreateOrderRequest req) {
        DeliveryDetails d = req.delivery();
        validateDeliveryDate(d.deliveryDate());
        Map<Long, Integer> cart = PricingService.merge(req.items());

        // Lock stock rows first so the availability check and decrement are atomic.
        Map<Long, FlowerInventory> inventory = new HashMap<>();
        inventoryRepository.lockByProductIds(cart.keySet()).forEach(i -> inventory.put(i.getProduct().getId(), i));

        FlowerOrder order = new FlowerOrder();
        BigDecimal subtotal = BigDecimal.ZERO;
        List<String> problems = new ArrayList<>();
        for (var e : cart.entrySet()) {
            FlowerProduct p = productRepository.findById(e.getKey()).orElse(null);
            FlowerInventory inv = inventory.get(e.getKey());
            int qty = e.getValue();
            if (p == null || inv == null) {
                problems.add("Product " + e.getKey() + " does not exist");
                continue;
            }
            if (!p.isActive()) {
                problems.add(p.getName() + " is no longer sold");
                continue;
            }
            if (inv.getQuantityAvailable() < qty) {
                problems.add(inv.getQuantityAvailable() == 0 ? p.getName() + " is out of stock"
                        : "Only " + inv.getQuantityAvailable() + " of " + p.getName() + " left");
                continue;
            }
            inv.setQuantityAvailable(inv.getQuantityAvailable() - qty);

            FlowerOrderItem item = new FlowerOrderItem();
            item.setOrder(order);
            item.setProduct(p);
            item.setProductName(p.getName());
            item.setUnitPrice(p.getPrice());
            item.setQuantity(qty);
            item.setLineTotal(p.getPrice().multiply(BigDecimal.valueOf(qty)).setScale(2, RoundingMode.HALF_UP));
            order.getItems().add(item);
            subtotal = subtotal.add(item.getLineTotal());
        }
        if (!problems.isEmpty()) {
            // Throwing rolls back any stock already decremented in this transaction.
            throw new ConflictException("Order could not be placed: " + String.join("; ", problems));
        }

        Customer customer = upsertCustomer(actor, req.customer());
        DeliveryAddress address = new DeliveryAddress();
        address.setCustomer(customer);
        address.setRecipientName(d.recipientName().trim());
        address.setRecipientPhone(d.recipientPhone().trim());
        address.setLine1(d.line1().trim());
        address.setLine2(blankToNull(d.line2()));
        address.setCity(d.city().trim());
        address.setState(blankToNull(d.state()));
        address.setPostalCode(d.postalCode().trim());
        address.setCountry(d.country().trim());
        address.setInstructions(blankToNull(d.instructions()));

        BigDecimal fee = pricingService.deliveryFee(subtotal);
        order.setOrderCode(codeGenerator.generate("FLW", orderRepository::existsByOrderCode));
        order.setCustomer(customer);
        order.setPlacedBy(userRepository.getReferenceById(actor.id()));
        order.setDeliveryAddress(address);
        order.setDeliveryDate(d.deliveryDate());
        order.setDeliverySlot(d.deliverySlot());
        order.setGiftMessage(blankToNull(d.giftMessage()));
        order.setSubtotal(subtotal.setScale(2, RoundingMode.HALF_UP));
        order.setDeliveryFee(fee);
        order.setTotal(subtotal.add(fee).setScale(2, RoundingMode.HALF_UP));
        order.setCurrency(props.florist().currency());
        order.setStatus(OrderStatus.PENDING);
        return toDto(orderRepository.saveAndFlush(order));
    }

    @Transactional(readOnly = true)
    public OrderDto track(AppUserPrincipal actor, String code) {
        return toDto(findAccessible(actor, code));
    }

    /**
     * Customers may cancel PENDING/CONFIRMED orders up to the cutoff before the delivery day starts.
     * Staff may cancel any PENDING/CONFIRMED order. Cancelling restores stock.
     */
    @Transactional
    public OrderDto cancel(AppUserPrincipal actor, String code) {
        FlowerOrder o = findAccessible(actor, code);
        if (!o.getStatus().isCancellable()) {
            throw new BadRequestException("Order " + o.getOrderCode() + " is " + o.getStatus()
                    + " and can no longer be cancelled");
        }
        if (!actor.isStaffOrAdmin() && !beforeCutoff(o)) {
            throw new BadRequestException("Orders can only be cancelled at least "
                    + props.florist().cancellationCutoffHours() + " hours before the delivery date. "
                    + "Please contact the shop for help.");
        }
        doCancel(o);
        return toDto(o);
    }

    @Transactional
    public OrderDto updateStatus(String code, OrderStatus next) {
        FlowerOrder o = orderRepository.findByOrderCodeIgnoreCase(code).orElseThrow(() -> notFound(code));
        if (!o.getStatus().canTransitionTo(next)) {
            throw new BadRequestException("Cannot change order status from " + o.getStatus() + " to " + next);
        }
        if (next == OrderStatus.CANCELLED) {
            doCancel(o);
        } else {
            o.setStatus(next);
        }
        return toDto(o);
    }

    @Transactional(readOnly = true)
    public PageResponse<OrderSummaryDto> search(AppUserPrincipal actor, OrderStatus status, LocalDate deliveryDate,
                                                Pageable pageable) {
        Long userFilter = actor.isStaffOrAdmin() ? null : actor.id();
        return PageResponse.of(orderRepository.search(userFilter, status, deliveryDate, pageable),
                OrderSummaryDto::from);
    }

    @Transactional(readOnly = true)
    public List<OrderSummaryDto> recentForUser(Long userId, int limit) {
        return orderRepository.findRecentForUser(userId, PageRequest.of(0, limit)).stream()
                .map(OrderSummaryDto::from).toList();
    }

    @Transactional(readOnly = true)
    public FloristStatsDto stats() {
        return new FloristStatsDto(productRepository.count(), productRepository.countLowStock(),
                orderRepository.countByStatusIn(List.of(OrderStatus.PENDING, OrderStatus.CONFIRMED,
                        OrderStatus.OUT_FOR_DELIVERY)),
                orderRepository.countByCreatedAtAfter(Instant.now(clock).minus(Duration.ofHours(24))));
    }

    public void validateDeliveryDate(LocalDate date) {
        LocalDate today = LocalDate.now(clock);
        if (!date.isAfter(today)) {
            throw new BadRequestException("Delivery date must be tomorrow (" + today.plusDays(1) + ") or later");
        }
        int max = props.florist().maxDeliveryDaysAhead();
        if (date.isAfter(today.plusDays(max))) {
            throw new BadRequestException("Delivery can be scheduled at most " + max + " days ahead");
        }
    }

    private boolean beforeCutoff(FlowerOrder o) {
        LocalDateTime deadline = o.getDeliveryDate().atStartOfDay().minusHours(props.florist().cancellationCutoffHours());
        return LocalDateTime.now(clock).isBefore(deadline);
    }

    private void doCancel(FlowerOrder o) {
        Map<Long, Integer> qty = new HashMap<>();
        o.getItems().forEach(i -> qty.merge(i.getProduct().getId(), i.getQuantity(), Integer::sum));
        inventoryRepository.lockByProductIds(qty.keySet())
                .forEach(inv -> inv.setQuantityAvailable(inv.getQuantityAvailable() + qty.get(inv.getProduct().getId())));
        o.setStatus(OrderStatus.CANCELLED);
        o.setCancelledAt(Instant.now(clock));
    }

    private FlowerOrder findAccessible(AppUserPrincipal actor, String code) {
        if (code == null || code.isBlank()) {
            throw new BadRequestException("Order ID is required");
        }
        FlowerOrder o = orderRepository.findByOrderCodeIgnoreCase(code.trim()).orElseThrow(() -> notFound(code));
        boolean owner = o.getPlacedBy() != null && o.getPlacedBy().getId().equals(actor.id());
        if (!owner && !actor.isStaffOrAdmin()) {
            throw notFound(code);
        }
        return o;
    }

    private Customer upsertCustomer(AppUserPrincipal actor, CustomerDetails details) {
        Customer c = customerRepository.findByUserId(actor.id()).orElseGet(() -> {
            Customer n = new Customer();
            n.setUser(userRepository.getReferenceById(actor.id()));
            return n;
        });
        c.setFullName(details.fullName().trim());
        c.setPhone(details.phone().trim());
        if (details.email() != null && !details.email().isBlank()) {
            c.setEmail(details.email().trim());
        }
        return customerRepository.save(c);
    }

    private OrderDto toDto(FlowerOrder o) {
        Customer c = o.getCustomer();
        boolean cancellable = o.getStatus().isCancellable() && beforeCutoff(o);
        return new OrderDto(o.getId(), o.getOrderCode(), o.getStatus(), c.getFullName(), c.getPhone(), c.getEmail(),
                AddressDto.from(o.getDeliveryAddress()), o.getDeliveryDate(), o.getDeliverySlot(),
                o.getDeliverySlot().label(), o.getGiftMessage(), o.getItems().stream().map(OrderItemDto::from).toList(),
                o.getSubtotal(), o.getDeliveryFee(), o.getTotal(), o.getCurrency(), cancellable, o.getCreatedAt(),
                o.getCancelledAt());
    }

    private static NotFoundException notFound(String code) {
        return new NotFoundException("Order " + code + " was not found");
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }
}
