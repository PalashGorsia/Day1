package com.aiagent.service;

import com.aiagent.dto.ChatDtos.*;
import com.aiagent.dto.PageResponse;
import com.aiagent.entity.*;
import com.aiagent.exception.BadRequestException;
import com.aiagent.exception.NotFoundException;
import com.aiagent.repository.ConversationRepository;
import com.aiagent.repository.MessageRepository;
import com.aiagent.repository.UserRepository;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Persistence of conversations and messages. Conversations are private to their owner and bound to one agent. */
@Service
@RequiredArgsConstructor
public class ConversationService {

    private final ConversationRepository conversationRepository;
    private final MessageRepository messageRepository;
    private final UserRepository userRepository;
    private final ObjectMapper mapper;

    /** Returns the existing conversation (validating owner and agent) or creates a new one. */
    @Transactional
    public Conversation openForChat(Long userId, AgentType agentType, Long conversationId, String firstMessage) {
        if (conversationId != null) {
            Conversation c = findOwned(userId, conversationId);
            if (c.getAgentType() != agentType) {
                throw new BadRequestException("This conversation belongs to the " + c.getAgentType()
                        + " assistant and cannot be continued with the " + agentType + " assistant");
            }
            return c;
        }
        Conversation c = new Conversation();
        c.setUser(userRepository.getReferenceById(userId));
        c.setAgentType(agentType);
        c.setTitle(titleFrom(firstMessage));
        return conversationRepository.save(c);
    }

    @Transactional
    public Message append(Long conversationId, MessageRole role, String content, String toolCallsJson,
                          String toolCallId, String toolName, String uiBlocksJson) {
        Conversation c = conversationRepository.findById(conversationId)
                .orElseThrow(() -> new NotFoundException("Conversation not found"));
        c.markUpdated();
        Message m = new Message();
        m.setConversation(c);
        m.setRole(role);
        m.setContent(content);
        m.setToolCalls(toolCallsJson);
        m.setToolCallId(toolCallId);
        m.setToolName(toolName);
        m.setUiBlocks(uiBlocksJson);
        return messageRepository.save(m);
    }

    /** Removes a turn's user message after a provider failure; drops the conversation if it is now empty. */
    @Transactional
    public void rollbackUserMessage(Long conversationId, Long messageId) {
        messageRepository.deleteById(messageId);
        messageRepository.flush();
        if (messageRepository.countByConversationId(conversationId) == 0) {
            conversationRepository.deleteById(conversationId);
        }
    }

    /** Most recent {@code window} messages in chronological order. */
    @Transactional(readOnly = true)
    public List<Message> recent(Long conversationId, int window) {
        List<Message> list = new ArrayList<>(messageRepository.findRecent(conversationId, PageRequest.of(0, window)));
        Collections.reverse(list);
        return list;
    }

    @Transactional(readOnly = true)
    public PageResponse<ConversationDto> list(Long userId, AgentType agentType, Pageable pageable) {
        var page = agentType == null
                ? conversationRepository.findByUserIdOrderByUpdatedAtDesc(userId, pageable)
                : conversationRepository.findByUserIdAndAgentTypeOrderByUpdatedAtDesc(userId, agentType, pageable);
        return PageResponse.of(page, ConversationService::toDto);
    }

    @Transactional(readOnly = true)
    public ConversationDetailDto detail(Long userId, Long conversationId) {
        Conversation c = findOwned(userId, conversationId);
        List<MessageDto> visible = messageRepository.findByConversationIdOrderByIdAsc(conversationId).stream()
                .filter(ConversationService::isVisible)
                .map(this::toMessageDto)
                .toList();
        return new ConversationDetailDto(toDto(c), visible);
    }

    @Transactional
    public ConversationDto rename(Long userId, Long conversationId, String title) {
        Conversation c = findOwned(userId, conversationId);
        c.setTitle(title.trim());
        return toDto(c);
    }

    @Transactional
    public void delete(Long userId, Long conversationId) {
        conversationRepository.delete(findOwned(userId, conversationId));
    }

    public MessageDto toMessageDto(Message m) {
        try {
            return new MessageDto(m.getId(), m.getRole().name().toLowerCase(), m.getContent(),
                    m.getUiBlocks() == null ? null : mapper.readTree(m.getUiBlocks()), m.getCreatedAt());
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Corrupt ui_blocks on message " + m.getId(), e);
        }
    }

    private Conversation findOwned(Long userId, Long conversationId) {
        Conversation c = conversationRepository.findById(conversationId)
                .orElseThrow(() -> new NotFoundException("Conversation not found"));
        if (!c.getUser().getId().equals(userId)) {
            throw new NotFoundException("Conversation not found");
        }
        return c;
    }

    /** Tool messages and pure tool-call steps are internal; users see their messages and the agent's replies. */
    private static boolean isVisible(Message m) {
        return switch (m.getRole()) {
            case USER -> true;
            case ASSISTANT -> (m.getContent() != null && !m.getContent().isBlank()) || m.getUiBlocks() != null;
            case TOOL -> false;
        };
    }

    static ConversationDto toDto(Conversation c) {
        return new ConversationDto(c.getId(), c.getAgentType(), c.getTitle(), c.getCreatedAt(), c.getUpdatedAt());
    }

    static String titleFrom(String text) {
        String t = text == null ? "" : text.strip().replaceAll("\\s+", " ");
        if (t.isEmpty()) {
            return "New conversation";
        }
        return t.length() <= 60 ? t : t.substring(0, 57) + "...";
    }
}
