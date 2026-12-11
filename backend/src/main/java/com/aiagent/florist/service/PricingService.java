package com.aiagent.florist.service;

import com.aiagent.config.AppProperties;
import com.aiagent.exception.BadRequestException;
import com.aiagent.florist.dto.FloristDtos.CartItem;
import com.aiagent.florist.dto.FloristDtos.QuoteDto;
import com.aiagent.florist.dto.FloristDtos.QuoteLine;
import com.aiagent.florist.entity.FlowerProduct;
import com.aiagent.florist.repository.FlowerProductRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;

/** Prices a cart using current database prices and stock. Never trusts client- or model-supplied prices. */
@Service
@RequiredArgsConstructor
public class PricingService {

    private final FlowerProductRepository productRepository;
    private final AppProperties props;

    @Transactional(readOnly = true)
    public QuoteDto quote(List<CartItem> items) {
        Map<Long, Integer> merged = merge(items);
        Map<Long, FlowerProduct> products = new HashMap<>();
        productRepository.findAllById(merged.keySet()).forEach(p -> products.put(p.getId(), p));

        List<QuoteLine> lines = new ArrayList<>();
        List<String> issues = new ArrayList<>();
        BigDecimal subtotal = BigDecimal.ZERO;
        for (var e : merged.entrySet()) {
            FlowerProduct p = products.get(e.getKey());
            if (p == null) {
                issues.add("Product " + e.getKey() + " does not exist");
                continue;
            }
            int qty = e.getValue();
            int stock = p.stock();
            boolean available = p.isActive() && stock >= qty;
            if (!p.isActive()) {
                issues.add(p.getName() + " is no longer sold");
            } else if (stock < qty) {
                issues.add(stock == 0 ? p.getName() + " is out of stock"
                        : "Only " + stock + " of " + p.getName() + " in stock (requested " + qty + ")");
            }
            BigDecimal lineTotal = p.getPrice().multiply(BigDecimal.valueOf(qty)).setScale(2, RoundingMode.HALF_UP);
            lines.add(new QuoteLine(p.getId(), p.getName(), p.getImageUrl(), p.getPrice(), qty, lineTotal, stock, available));
            subtotal = subtotal.add(lineTotal);
        }
        BigDecimal fee = deliveryFee(subtotal);
        return new QuoteDto(lines, subtotal.setScale(2, RoundingMode.HALF_UP), fee,
                subtotal.add(fee).setScale(2, RoundingMode.HALF_UP), props.florist().currency(),
                props.florist().freeDeliveryThreshold(), issues.isEmpty() && !lines.isEmpty(), issues);
    }

    public BigDecimal deliveryFee(BigDecimal subtotal) {
        var f = props.florist();
        return subtotal.compareTo(f.freeDeliveryThreshold()) >= 0 ? BigDecimal.ZERO.setScale(2)
                : f.deliveryFee().setScale(2, RoundingMode.HALF_UP);
    }

    /** Combines duplicate product lines; keeps first-seen order. */
    public static Map<Long, Integer> merge(List<CartItem> items) {
        if (items == null || items.isEmpty()) {
            throw new BadRequestException("The cart is empty");
        }
        Map<Long, Integer> merged = new LinkedHashMap<>();
        for (CartItem i : items) {
            if (i.productId() == null || i.quantity() == null || i.quantity() < 1) {
                throw new BadRequestException("Each cart item needs a productId and a quantity of at least 1");
            }
            merged.merge(i.productId(), i.quantity(), Integer::sum);
        }
        if (merged.values().stream().anyMatch(q -> q > 50)) {
            throw new BadRequestException("Maximum quantity per product is 50");
        }
        return merged;
    }
}
