package com.aiagent.florist.service;

import com.aiagent.exception.BadRequestException;
import com.aiagent.exception.ConflictException;
import com.aiagent.exception.NotFoundException;
import com.aiagent.florist.dto.FloristDtos.*;
import com.aiagent.florist.entity.FlowerCategory;
import com.aiagent.florist.entity.FlowerInventory;
import com.aiagent.florist.entity.FlowerProduct;
import com.aiagent.florist.repository.FlowerOrderRepository;
import com.aiagent.florist.repository.FlowerProductRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;

@Service
@RequiredArgsConstructor
public class ProductService {

    private static final int MAX_RECOMMENDATIONS = 6;

    private final FlowerProductRepository productRepository;
    private final FlowerOrderRepository orderRepository;
    private final CategoryService categoryService;

    @Transactional(readOnly = true)
    public List<ProductDto> search(String category, String q, String occasion, BigDecimal maxPrice, boolean activeOnly) {
        Long categoryId = null;
        if (category != null && !category.isBlank()) {
            var c = categoryService.resolve(category);
            if (c.isEmpty()) {
                return List.of();
            }
            categoryId = c.get().getId();
        }
        return productRepository.search(categoryId, blankToNull(q), Occasions.normalize(occasion), maxPrice, activeOnly)
                .stream().map(ProductDto::from).toList();
    }

    @Transactional(readOnly = true)
    public ProductDto get(Long id) {
        return ProductDto.from(findDetailed(id));
    }

    /**
     * Recommends in-stock products for an occasion within a budget, preferring the options that make the best
     * use of the budget. Falls back to general in-budget products, then to the closest options above budget,
     * and says so in {@code note} — never pretends a fallback is an occasion match.
     */
    @Transactional(readOnly = true)
    public RecommendationDto recommend(String occasion, BigDecimal budget) {
        if (budget != null && budget.signum() <= 0) {
            throw new BadRequestException("Budget must be greater than zero");
        }
        String tag = Occasions.normalize(occasion);
        Comparator<FlowerProduct> bestUseOfBudget = Comparator.comparing(FlowerProduct::getPrice).reversed();

        List<FlowerProduct> matches = inStock(productRepository.search(null, null, tag, budget, true));
        if (!matches.isEmpty()) {
            return new RecommendationDto(tag, budget, true,
                    matches.stream().sorted(bestUseOfBudget).limit(MAX_RECOMMENDATIONS).map(ProductDto::from).toList(),
                    null);
        }
        List<FlowerProduct> general = inStock(productRepository.search(null, null, null, budget, true));
        if (!general.isEmpty()) {
            return new RecommendationDto(tag, budget, false,
                    general.stream().sorted(bestUseOfBudget).limit(MAX_RECOMMENDATIONS).map(ProductDto::from).toList(),
                    "No in-stock products are tagged for '" + tag + "' within budget; these are other in-stock options within budget.");
        }
        List<FlowerProduct> above = inStock(productRepository.search(null, null, tag, null, true));
        if (above.isEmpty()) {
            above = inStock(productRepository.search(null, null, null, null, true));
        }
        return new RecommendationDto(tag, budget, false,
                above.stream().sorted(Comparator.comparing(FlowerProduct::getPrice)).limit(3).map(ProductDto::from).toList(),
                above.isEmpty() ? "No products are currently in stock."
                        : "Nothing in stock fits the budget; these are the most affordable in-stock options (above budget).");
    }

    @Transactional
    public ProductDto create(ProductRequest req) {
        if (productRepository.existsByNameIgnoreCase(req.name().trim())) {
            throw new ConflictException("A product with this name already exists");
        }
        FlowerProduct p = new FlowerProduct();
        FlowerInventory inv = new FlowerInventory();
        inv.setProduct(p);
        p.setInventory(inv);
        apply(p, req);
        return ProductDto.from(productRepository.save(p));
    }

    @Transactional
    public ProductDto update(Long id, ProductRequest req) {
        FlowerProduct p = findDetailed(id);
        if (!p.getName().equalsIgnoreCase(req.name().trim()) && productRepository.existsByNameIgnoreCase(req.name().trim())) {
            throw new ConflictException("A product with this name already exists");
        }
        apply(p, req);
        return ProductDto.from(productRepository.saveAndFlush(p));
    }

    @Transactional
    public ProductDto updateStock(Long id, StockUpdateRequest req) {
        FlowerProduct p = findDetailed(id);
        p.getInventory().setQuantityAvailable(req.quantityAvailable());
        if (req.reorderLevel() != null) {
            p.getInventory().setReorderLevel(req.reorderLevel());
        }
        return ProductDto.from(productRepository.saveAndFlush(p));
    }

    @Transactional
    public ProductDto setImageUrl(Long id, String url) {
        FlowerProduct p = findDetailed(id);
        p.setImageUrl(url);
        return ProductDto.from(p);
    }

    /** Hard-deletes a never-ordered product; products with order history are deactivated instead. */
    @Transactional
    public boolean delete(Long id) {
        FlowerProduct p = findDetailed(id);
        if (orderRepository.existsByItems_Product_Id(id)) {
            p.setActive(false);
            return false;
        }
        productRepository.delete(p);
        return true;
    }

    public FlowerProduct findDetailed(Long id) {
        return productRepository.findDetailed(id).orElseThrow(() -> new NotFoundException("Product not found: " + id));
    }

    private void apply(FlowerProduct p, ProductRequest req) {
        FlowerCategory category = categoryService.find(req.categoryId());
        p.setCategory(category);
        p.setName(req.name().trim());
        p.setDescription(blankToNull(req.description()));
        p.setPrice(req.price());
        p.setImageUrl(blankToNull(req.imageUrl()));
        p.setBouquet(Boolean.TRUE.equals(req.bouquet()));
        p.setBouquetDetails(blankToNull(req.bouquetDetails()));
        if (req.active() != null) {
            p.setActive(req.active());
        }
        if (req.occasions() != null) {
            p.getOccasions().clear();
            p.getOccasions().addAll(req.occasions().stream().map(Occasions::normalize).filter(Objects::nonNull)
                    .collect(java.util.stream.Collectors.toCollection(LinkedHashSet::new)));
        }
        if (req.stock() != null) {
            p.getInventory().setQuantityAvailable(req.stock());
        }
        if (req.reorderLevel() != null) {
            p.getInventory().setReorderLevel(req.reorderLevel());
        }
    }

    private static List<FlowerProduct> inStock(List<FlowerProduct> products) {
        return products.stream().filter(p -> p.stock() > 0).toList();
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }
}
