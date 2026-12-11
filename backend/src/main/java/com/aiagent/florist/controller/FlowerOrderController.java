package com.aiagent.florist.controller;

import com.aiagent.dto.PageResponse;
import com.aiagent.florist.dto.FloristDtos.*;
import com.aiagent.florist.entity.OrderStatus;
import com.aiagent.florist.service.FlowerOrderService;
import com.aiagent.florist.service.PricingService;
import com.aiagent.security.CurrentUser;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;

@RestController
@RequestMapping("/api/florist/orders")
@RequiredArgsConstructor
public class FlowerOrderController {

    private final FlowerOrderService orderService;
    private final PricingService pricingService;

    @PostMapping("/quote")
    public QuoteDto quote(@Valid @RequestBody QuoteRequest req) {
        return pricingService.quote(req.items());
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public OrderDto create(@Valid @RequestBody CreateOrderRequest req) {
        return orderService.create(CurrentUser.get(), req);
    }

    /** Staff see all orders; customers see only their own. */
    @GetMapping
    public PageResponse<OrderSummaryDto> search(
            @RequestParam(required = false) OrderStatus status,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate deliveryDate,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        var pageable = PageRequest.of(Math.max(page, 0), Math.min(Math.max(size, 1), 100),
                Sort.by(Sort.Direction.DESC, "createdAt"));
        return orderService.search(CurrentUser.get(), status, deliveryDate, pageable);
    }

    @GetMapping("/stats")
    @PreAuthorize("hasAnyRole('ADMIN','STAFF')")
    public FloristStatsDto stats() {
        return orderService.stats();
    }

    @GetMapping("/{code}")
    public OrderDto track(@PathVariable String code) {
        return orderService.track(CurrentUser.get(), code);
    }

    @PostMapping("/{code}/cancel")
    public OrderDto cancel(@PathVariable String code) {
        return orderService.cancel(CurrentUser.get(), code);
    }

    @PatchMapping("/{code}/status")
    @PreAuthorize("hasAnyRole('ADMIN','STAFF')")
    public OrderDto updateStatus(@PathVariable String code, @Valid @RequestBody OrderStatusUpdateRequest req) {
        return orderService.updateStatus(code, req.status());
    }
}
