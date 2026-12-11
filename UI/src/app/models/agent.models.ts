export type RuntimeEnv = 'clinic' | 'florist';

export interface AdditionalRuntimeParams {
  siteName: string;
  branchLocation: string;
  currency: string;
  customerTier: 'standard' | 'vip';
}

export interface TraceStep {
  stage: 'runtime_loader' | 'intelligence_layer' | 'brain' | 'body_tool' | 'response';
  title: string;
  detail: unknown;
  timestamp: string;
}

export interface ChatResponse {
  sessionId: string;
  runtimeEnv: RuntimeEnv;
  queryCategory: string;
  brainMode: string;
  reply: string;
  trace: TraceStep[];
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  queryCategory?: string;
  brainMode?: string;
  timestamp: string;
}

export interface PlaybookDefinition {
  env: string;
  domainTitle: string;
  assistantName: string;
  persona: string;
  mission: string;
  requiredActionFields: string[];
  operatingRules: string[];
  guardrails: string[];
  allowedToolNames: string[];
  faqs: Record<string, string>;
}

export interface StateResponse {
  runtimeEnv: RuntimeEnv;
  playbook: PlaybookDefinition;
  slots?: Array<{
    id: string;
    doctorName: string;
    specialty: string;
    date: string;
    time: string;
    fee: number;
    booked: boolean;
  }>;
  appointments?: Array<{
    appointmentId: string;
    patientName: string;
    phone: string;
    doctorName: string;
    specialty: string;
    date: string;
    time: string;
    reason: string;
    status: string;
  }>;
  catalog?: Array<{
    id: string;
    name: string;
    category: string;
    price: number;
    stock: number;
    description: string;
  }>;
  orders?: Array<{
    orderId: string;
    customerName: string;
    recipientName: string;
    bouquetName: string;
    quantity: number;
    totalPrice: number;
    deliveryAddress: string;
    deliveryDate: string;
    cardMessage: string;
    status: string;
  }>;
}
