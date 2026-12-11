package com.aiagent.controller;

import com.aiagent.dto.ChatDtos.*;
import com.aiagent.dto.PageResponse;
import com.aiagent.entity.AgentType;
import com.aiagent.security.CurrentUser;
import com.aiagent.service.ConversationService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** A user's own conversation history. */
@RestController
@RequestMapping("/api/conversations")
@RequiredArgsConstructor
public class ConversationController {

    private final ConversationService conversationService;

    @GetMapping
    public PageResponse<ConversationDto> list(@RequestParam(required = false) String agent,
                                              @RequestParam(defaultValue = "0") int page,
                                              @RequestParam(defaultValue = "20") int size) {
        AgentType type = agent == null || agent.isBlank() ? null : AgentType.fromPath(agent);
        return conversationService.list(CurrentUser.get().id(), type,
                PageRequest.of(Math.max(page, 0), Math.min(Math.max(size, 1), 100)));
    }

    @GetMapping("/{id}")
    public ConversationDetailDto get(@PathVariable Long id) {
        return conversationService.detail(CurrentUser.get().id(), id);
    }

    @PatchMapping("/{id}")
    public ConversationDto rename(@PathVariable Long id, @Valid @RequestBody RenameConversationRequest req) {
        return conversationService.rename(CurrentUser.get().id(), id, req.title());
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable Long id) {
        conversationService.delete(CurrentUser.get().id(), id);
    }
}
