package com.aiagent.florist.repository;

import com.aiagent.florist.entity.FlowerOrder;
import com.aiagent.florist.entity.OrderStatus;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

public interface FlowerOrderRepository extends JpaRepository<FlowerOrder, Long> {

    @EntityGraph(attributePaths = {"customer", "deliveryAddress", "items"})
    Optional<FlowerOrder> findByOrderCodeIgnoreCase(String code);

    boolean existsByOrderCode(String code);

    @EntityGraph(attributePaths = {"customer", "deliveryAddress"})
    @Query("""
            select o from FlowerOrder o
            where (:userId is null or o.placedBy.id = :userId)
              and (:status is null or o.status = :status)
              and (cast(:deliveryDate as date) is null or o.deliveryDate = :deliveryDate)
            """)
    Page<FlowerOrder> search(Long userId, OrderStatus status, LocalDate deliveryDate, Pageable pageable);

    @EntityGraph(attributePaths = {"customer", "deliveryAddress", "items"})
    @Query("select o from FlowerOrder o where o.placedBy.id = :userId order by o.createdAt desc")
    List<FlowerOrder> findRecentForUser(Long userId, Pageable pageable);

    long countByStatusIn(List<OrderStatus> statuses);

    long countByCreatedAtAfter(Instant since);

    boolean existsByItems_Product_Id(Long productId);
}
