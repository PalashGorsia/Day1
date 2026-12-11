package com.aiagent.florist.controller;

import com.aiagent.florist.dto.FloristDtos.*;
import com.aiagent.florist.service.ImageStorageService;
import com.aiagent.florist.service.ProductService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/florist/products")
@RequiredArgsConstructor
public class ProductController {

    private final ProductService productService;
    private final ImageStorageService imageStorageService;

    @GetMapping
    public List<ProductDto> search(@RequestParam(required = false) String category,
                                   @RequestParam(required = false) String q,
                                   @RequestParam(required = false) String occasion,
                                   @RequestParam(required = false) BigDecimal maxPrice,
                                   @RequestParam(defaultValue = "true") boolean activeOnly) {
        return productService.search(category, q, occasion, maxPrice, activeOnly);
    }

    @GetMapping("/recommendations")
    public RecommendationDto recommend(@RequestParam String occasion, @RequestParam(required = false) BigDecimal budget) {
        return productService.recommend(occasion, budget);
    }

    @GetMapping("/{id}")
    public ProductDto get(@PathVariable Long id) {
        return productService.get(id);
    }

    @PostMapping
    @PreAuthorize("hasAnyRole('ADMIN','STAFF')")
    @ResponseStatus(HttpStatus.CREATED)
    public ProductDto create(@Valid @RequestBody ProductRequest req) {
        return productService.create(req);
    }

    @PutMapping("/{id}")
    @PreAuthorize("hasAnyRole('ADMIN','STAFF')")
    public ProductDto update(@PathVariable Long id, @Valid @RequestBody ProductRequest req) {
        return productService.update(id, req);
    }

    @PutMapping("/{id}/stock")
    @PreAuthorize("hasAnyRole('ADMIN','STAFF')")
    public ProductDto updateStock(@PathVariable Long id, @Valid @RequestBody StockUpdateRequest req) {
        return productService.updateStock(id, req);
    }

    @PostMapping(value = "/{id}/image", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("hasAnyRole('ADMIN','STAFF')")
    public ProductDto uploadImage(@PathVariable Long id, @RequestParam("file") MultipartFile file) {
        productService.findDetailed(id); // 404 before writing anything to disk
        return productService.setImageUrl(id, imageStorageService.storeProductImage(file));
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasAnyRole('ADMIN','STAFF')")
    public ResponseEntity<Map<String, Object>> delete(@PathVariable Long id) {
        boolean deleted = productService.delete(id);
        return ResponseEntity.ok(Map.of("deleted", deleted, "deactivated", !deleted,
                "message", deleted ? "Product deleted" : "Product has order history and was deactivated instead"));
    }
}
