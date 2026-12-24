import type { Principal } from "@dfinity/principal";
import type { ActorMethod } from "@dfinity/agent";

export type OrderStatus =
  | { Created: null }
  | { PaymentVerified: null }
  | { Accepted: null }
  | {
      ProofSubmitted: {
        live_url: string;
        platform: string;
        submitted_at: bigint;
      };
    }
  | { Approved: null }
  | { Settled: { tx_hash: [] | [string] } }
  | { Disputed: { reason: string } };

export interface Order {
  order_id: string;
  evm_tx_hash: string;
  advertiser_address: string;
  influencer_address: string;
  amount_usdc_raw: bigint;
  status: OrderStatus;
  created_at: bigint;
  nonce: bigint;
  escrow_address: [] | [string];
}

export interface CreateOrderArgs {
  order_id: string;
  evm_tx_hash: string;
  advertiser_address: string;
  influencer_address: string;
  amount_usdc_raw: bigint;
  escrow_address: [] | [string];
}

export interface SubmitProofArgs {
  order_id: string;
  live_url: string;
  platform: string;
}

export interface SettlementSignatureResponse {
  order_id: string;
  influencer_address: string;
  amount_usdc_raw: bigint;
  nonce: bigint;
  signature_hex: string;
}

export interface InfluencerProfile {
  principal: Principal;
  evm_address: string;
  handle: string;
  platform: string;
  followers: bigint;
  avg_views: bigint;
  engagement_rate_bps: number;
  bot_score_pct: number;
}

export interface HttpHeader {
  name: string;
  value: string;
}

export interface HttpResponse {
  status: bigint;
  headers: Array<HttpHeader>;
  body: Uint8Array | number[];
}

export interface TransformArgs {
  response: HttpResponse;
  context: Uint8Array | number[];
}

export interface _SERVICE {
  initiate_order: ActorMethod<[CreateOrderArgs], { Ok: Order } | { Err: string }>;
  verify_payment: ActorMethod<[string], { Ok: Order } | { Err: string }>;
  accept_order: ActorMethod<[string, string], { Ok: Order } | { Err: string }>;
  submit_proof: ActorMethod<[SubmitProofArgs, string], { Ok: Order } | { Err: string }>;
  approve_and_release: ActorMethod<
    [string, string, bigint, string],
    { Ok: SettlementSignatureResponse } | { Err: string }
  >;
  get_evm_signer_address: ActorMethod<[], { Ok: string } | { Err: string }>;
  set_operator: ActorMethod<[Principal], { Ok: null } | { Err: string }>;
  set_settlement_config: ActorMethod<
    [{ chain_id: bigint; escrow_address: string; evm_rpc_url: string; key_name: string }],
    { Ok: null } | { Err: string }
  >;
  upsert_influencer: ActorMethod<[string, string, string, bigint, bigint, number, number], { Ok: boolean } | { Err: string }>;
  update_influencer_metrics: ActorMethod<[string, bigint, number, number], { Ok: boolean } | { Err: string }>;
  get_order: ActorMethod<[string], [] | [Order]>;
  list_orders: ActorMethod<[], Array<Order>>;
  list_influencers: ActorMethod<[], Array<InfluencerProfile>>;
  transform_http_response: ActorMethod<[TransformArgs], HttpResponse>;
}

export declare const idlFactory: ({ IDL }: { IDL: any }) => any;
export declare const init: ({ IDL }: { IDL: any }) => any[];
