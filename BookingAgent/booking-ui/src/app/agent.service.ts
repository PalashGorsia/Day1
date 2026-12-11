import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

/** Base URL of the .NET BookingAgent.Api (see its launchSettings.json). */
export const API_BASE = 'https://localhost:7271/api';

export interface AgentAction {
  tool: string;
  succeeded: boolean;
  result: string;
}

export interface AgentReply {
  sessionId: string;
  reply: string;
  actions: AgentAction[];
}

export interface Appointment {
  id: string;
  clinicianName: string;
  start: string;
  patientName: string;
  reason: string;
  status: string;
}

export interface FlowerOrder {
  id: string;
  lines: { productName: string; quantity: number; unitPrice: number }[];
  total: number;
  customerName: string;
  deliveryAddress: string;
  deliveryDate: string;
  status: string;
}

export interface Bookings {
  appointments: Appointment[];
  orders: FlowerOrder[];
}

@Injectable({ providedIn: 'root' })
export class AgentService {
  private readonly http = inject(HttpClient);

  chat(sessionId: string | null, message: string): Observable<AgentReply> {
    return this.http.post<AgentReply>(`${API_BASE}/chat`, { sessionId, message });
  }

  reset(sessionId: string): Observable<void> {
    return this.http.delete<void>(`${API_BASE}/chat/${sessionId}`);
  }

  bookings(): Observable<Bookings> {
    return this.http.get<Bookings>(`${API_BASE}/bookings`);
  }
}
