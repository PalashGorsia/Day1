package com.aiagent.florist;

import com.aiagent.exception.BadRequestException;
import com.aiagent.florist.dto.FloristDtos.CartItem;
import com.aiagent.florist.entity.OrderStatus;
import com.aiagent.florist.service.Occasions;
import com.aiagent.florist.service.PricingService;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class FloristUnitTest {

    @Test
    void occasionsAreNormalized() {
        assertThat(Occasions.normalize("Valentine's Day")).isEqualTo("valentines");
        assertThat(Occasions.normalize(" BDAY ")).isEqualTo("birthday");
        assertThat(Occasions.normalize("Get well soon")).isEqualTo("get-well");
        assertThat(Occasions.normalize("anniversary")).isEqualTo("anniversary");
        assertThat(Occasions.normalize(" ")).isNull();
    }

    @Test
    void cartMergeCombinesDuplicatesAndValidates() {
        assertThat(PricingService.merge(List.of(new CartItem(1L, 2), new CartItem(2L, 1), new CartItem(1L, 3))))
                .containsExactly(java.util.Map.entry(1L, 5), java.util.Map.entry(2L, 1));
        assertThatThrownBy(() -> PricingService.merge(List.of())).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> PricingService.merge(List.of(new CartItem(1L, 30), new CartItem(1L, 30))))
                .isInstanceOf(BadRequestException.class);
    }

    @Test
    void orderStatusTransitions() {
        assertThat(OrderStatus.PENDING.canTransitionTo(OrderStatus.CONFIRMED)).isTrue();
        assertThat(OrderStatus.PENDING.canTransitionTo(OrderStatus.DELIVERED)).isFalse();
        assertThat(OrderStatus.OUT_FOR_DELIVERY.canTransitionTo(OrderStatus.CANCELLED)).isFalse();
        assertThat(OrderStatus.DELIVERED.isCancellable()).isFalse();
    }
}
