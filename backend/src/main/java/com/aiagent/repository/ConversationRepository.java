package com.aiagent.repository;

import com.aiagent.entity.AgentType;
import com.aiagent.entity.Conversation;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ConversationRepository extends JpaRepository<Conversation, Long> {
    Page<Conversation> findByUserIdOrderByUpdatedAtDesc(Long userId, Pageable pageable);

    Page<Conversation> findByUserIdAndAgentTypeOrderByUpdatedAtDesc(Long userId, AgentType agentType, Pageable pageable);

    long countByUserIdAndAgentType(Long userId, AgentType agentType);
}
