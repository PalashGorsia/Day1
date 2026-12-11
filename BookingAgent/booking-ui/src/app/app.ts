import { Component, ElementRef, OnInit, inject, signal, viewChild } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AgentAction, AgentService, Bookings } from './agent.service';

interface ChatMessage {
  from: 'user' | 'agent' | 'error';
  text: string;
  actions?: AgentAction[];
}

const ACTION_LABELS: Record<string, string> = {
  book_appointment: 'Appointment booked',
  cancel_appointment: 'Appointment cancelled',
  place_flower_order: 'Flower order placed',
};

@Component({
  selector: 'app-root',
  imports: [FormsModule, DatePipe, CurrencyPipe],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  private readonly agent = inject(AgentService);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');

  protected readonly messages = signal<ChatMessage[]>([
    {
      from: 'agent',
      text: 'Hi! I can book a clinic appointment or order flowers for delivery. What would you like to do?',
    },
  ]);
  protected readonly bookings = signal<Bookings>({ appointments: [], orders: [] });
  protected readonly busy = signal(false);
  protected draft = '';
  private sessionId: string | null = null;

  protected readonly suggestions = [
    'Book a dermatologist for tomorrow afternoon',
    'Send birthday flowers to my mom on Friday',
    'I need a pediatrician and get-well flowers for my son',
  ];

  ngOnInit(): void {
    this.refreshBookings();
  }

  protected label(action: AgentAction): string {
    return action.succeeded ? ACTION_LABELS[action.tool] ?? action.tool : `${ACTION_LABELS[action.tool] ?? action.tool}: failed`;
  }

  protected send(text: string = this.draft): void {
    const message = text.trim();
    if (!message || this.busy()) {
      return;
    }

    this.draft = '';
    this.push({ from: 'user', text: message });
    this.busy.set(true);

    this.agent.chat(this.sessionId, message).subscribe({
      next: (res) => {
        this.sessionId = res.sessionId;
        this.push({ from: 'agent', text: res.reply, actions: res.actions });
        if (res.actions.some((a) => a.succeeded)) {
          this.refreshBookings();
        }
      },
      error: () => {
        this.push({ from: 'error', text: 'Could not reach the booking agent. Is the API running?' });
        this.busy.set(false);
      },
      complete: () => this.busy.set(false),
    });
  }

  protected newChat(): void {
    if (this.sessionId) {
      this.agent.reset(this.sessionId).subscribe();
    }
    this.sessionId = null;
    this.messages.set(this.messages().slice(0, 1));
  }

  private push(message: ChatMessage): void {
    this.messages.update((list) => [...list, message]);
    queueMicrotask(() => {
      const el = this.scroller()?.nativeElement;
      el?.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    });
  }

  private refreshBookings(): void {
    this.agent.bookings().subscribe({ next: (b) => this.bookings.set(b), error: () => {} });
  }
}
