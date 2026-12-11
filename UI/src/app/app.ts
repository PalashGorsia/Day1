import { Component, OnInit, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AgentApiService } from './services/agent-api.service';
import {
  AdditionalRuntimeParams,
  ChatMessage,
  RuntimeEnv,
  StateResponse,
} from './models/agent.models';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  private readonly api = inject(AgentApiService);

  readonly sessionId = signal<string>('customer-01');
  readonly runtimeEnv = signal<RuntimeEnv>('clinic');
  readonly isLoading = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly userInput = signal<string>('');
  readonly stateSnapshot = signal<StateResponse | null>(null);

  readonly runtimeParams = computed<AdditionalRuntimeParams>(() =>
    this.runtimeEnv() === 'clinic'
      ? {
          siteName: 'Sunrise Health Clinic',
          branchLocation: 'Downtown Medical Plaza',
          currency: 'USD',
          customerTier: 'standard',
        }
      : {
          siteName: 'BloomCraft Florist',
          branchLocation: 'Botanical Market Street',
          currency: 'USD',
          customerTier: 'standard',
        }
  );

  readonly messages = signal<ChatMessage[]>([
    {
      role: 'assistant',
      content:
        'Hello! Welcome to **Sunrise Health Clinic**. I can help you check doctor availability, book an appointment, or check an existing booking.',
      timestamp: new Date().toLocaleTimeString(),
    },
  ]);

  readonly starterPrompts = computed(() => {
    if (this.runtimeEnv() === 'clinic') {
      return [
        'What doctors & services are available?',
        'Show open dental slots',
        'I want to book an appointment',
        'Check status of APT-9001',
      ];
    }
    return [
      'Show me your flower catalog',
      'Can you deliver on 2026-12-12?',
      'I want to order a bouquet',
      'Track order ORD-5001',
    ];
  });

  ngOnInit(): void {
    this.loadState();
  }

  switchEnvironment(env: RuntimeEnv): void {
    if (this.runtimeEnv() === env) return;
    this.runtimeEnv.set(env);
    this.messages.set([
      {
        role: 'assistant',
        content:
          env === 'clinic'
            ? 'Hello! Welcome to **Sunrise Health Clinic**. How can I help you with your visit today?'
            : 'Hello! Welcome to **BloomCraft Florist**. What occasion are we celebrating today?',
        timestamp: new Date().toLocaleTimeString(),
      },
    ]);
    this.errorMessage.set(null);
    this.loadState();
  }

  loadState(): void {
    this.api.getState(this.runtimeEnv()).subscribe({
      next: (res) => {
        this.stateSnapshot.set(res);
        this.errorMessage.set(null);
      },
      error: () => {
        this.errorMessage.set('Unable to connect to the assistant service. Please ensure the API is running.');
      },
    });
  }

  sendPrompt(text?: string): void {
    const content = (text ?? this.userInput()).trim();
    if (!content || this.isLoading()) return;

    this.errorMessage.set(null);
    this.userInput.set('');
    this.messages.update((list) => [
      ...list,
      {
        role: 'user',
        content,
        timestamp: new Date().toLocaleTimeString(),
      },
    ]);

    this.isLoading.set(true);
    this.api
      .chat(this.sessionId(), content, this.runtimeEnv(), this.runtimeParams())
      .subscribe({
        next: (res) => {
          this.isLoading.set(false);
          this.messages.update((list) => [
            ...list,
            {
              role: 'assistant',
              content: res.reply,
              timestamp: new Date().toLocaleTimeString(),
            },
          ]);
          this.loadState();
        },
        error: (err) => {
          this.isLoading.set(false);
          this.errorMessage.set(err?.error?.error || 'Something went wrong. Please try again.');
        },
      });
  }

  selectSlot(slotId: string): void {
    this.sendPrompt(`I would like to book ${slotId}`);
  }

  selectBouquet(bouquetName: string): void {
    this.sendPrompt(`I would like to order ${bouquetName}`);
  }

  resetConversation(): void {
    this.api.resetSession(this.sessionId(), this.runtimeEnv()).subscribe({
      next: () => {
        this.messages.set([
          {
            role: 'assistant',
            content:
              this.runtimeEnv() === 'clinic'
                ? 'Started a fresh chat for **Sunrise Health Clinic**. How can I help you?'
                : 'Started a fresh chat for **BloomCraft Florist**. Which bouquet would you like to explore?',
            timestamp: new Date().toLocaleTimeString(),
          },
        ]);
      },
    });
  }
}
