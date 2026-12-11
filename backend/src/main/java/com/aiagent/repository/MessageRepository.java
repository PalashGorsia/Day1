package com.aiagent.repository;

import com.aiagent.entity.Message;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.List;

public interface MessageRepository extends JpaRepository<Message, Long> {
    List<Message> findByConversationIdOrderByIdAsc(Long conversationId);

    /** Most recent messages first; caller reverses for chronological order. */
    @Query("select m from Message m where m.conversation.id = :conversationId order by m.id desc")
    List<Message> findRecent(Long conversationId, Pageable pageable);

    long countByConversationId(Long conversationId);
}
