import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import {
  AdditionalRuntimeParams,
  ChatResponse,
  RuntimeEnv,
  StateResponse,
} from '../models/agent.models';

@Injectable({ providedIn: 'root' })
export class AgentApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = 'http://localhost:5000/api/agent';

  chat(
    sessionId: string,
    message: string,
    runtimeEnv: RuntimeEnv,
    additionalParams: AdditionalRuntimeParams
  ): Observable<ChatResponse> {
    return this.http.post<ChatResponse>(`${this.baseUrl}/chat`, {
      sessionId,
      message,
      runtimeEnv,
      additionalParams,
    });
  }

  getState(env: RuntimeEnv): Observable<StateResponse> {
    return this.http.get<StateResponse>(`${this.baseUrl}/state`, {
      params: { env },
    });
  }

  resetSession(sessionId: string, env?: RuntimeEnv): Observable<unknown> {
    const params: Record<string, string> = { sessionId };
    if (env) params['env'] = env;
    return this.http.post(`${this.baseUrl}/reset`, null, { params });
  }
}
