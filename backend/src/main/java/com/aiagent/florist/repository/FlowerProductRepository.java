package com.aiagent.florist.repository;

import com.aiagent.florist.entity.FlowerProduct;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;

public interface FlowerProductRepository extends JpaRepository<FlowerProduct, Long> {

    @EntityGraph(attributePaths = {"category", "inventory"})
    @Query("""
            select distinct p from FlowerProduct p
            where (:activeOnly = false or p.active = true)
              and (:categoryId is null or p.category.id = :categoryId)
              and (:q is null or lower(p.name) like lower(concat('%', cast(:q as string), '%'))
                   or lower(p.description) like lower(concat('%', cast(:q as string), '%')))
              and (:occasion is null or :occasion member of p.occasions)
              and (:maxPrice is null or p.price <= :maxPrice)
            order by p.name
            """)
    List<FlowerProduct> search(Long categoryId, String q, String occasion, BigDecimal maxPrice, boolean activeOnly);

    @EntityGraph(attributePaths = {"category", "inventory"})
    @Query("select p from FlowerProduct p where p.id = :id")
    Optional<FlowerProduct> findDetailed(Long id);

    boolean existsByNameIgnoreCase(String name);

    long countByCategoryId(Long categoryId);

    @Query("select count(p) from FlowerProduct p where p.active = true and p.inventory.quantityAvailable <= p.inventory.reorderLevel")
    long countLowStock();
}
