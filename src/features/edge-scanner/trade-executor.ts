import { api_base } from '@/external/bot-skeleton';
import type { TradeContractSpec } from './types';

// Dedicated req_id namespace far above @deriv/deriv-api's internal counter
// and separate from manual-trade's useProposal (900_000_000+).
let reqIdCounter = 800_000_000;

export interface ExecuteTradeParams {
    symbol: string;
    currency: string;
    stake: number;
    spec: TradeContractSpec;
    onWatchingContract?: (contractId: number) => void;
}

export interface ExecuteTradeResult {
    contractId: number;
    symbol: string;
    stake: number;
    profit: number;
    won: boolean;
    buyPrice: number;
    payout: number;
    exitTickDisplay?: string;
}

/**
 * Helper to send a request on the shared app api_base connection and await
 * the matching response by req_id.
 */
const sendWithReqId = <T = any>(
    payload: Record<string, unknown>,
    expectedMsgType: string,
    timeoutMs = 15000
): Promise<T> => {
    const api = api_base.api;
    if (!api) {
        return Promise.reject(new Error('Deriv API connection is not ready.'));
    }

    const reqId = reqIdCounter++;

    return new Promise<T>((resolve, reject) => {
        let settled = false;

        const timer = window.setTimeout(() => {
            if (settled) return;
            settled = true;
            sub.unsubscribe();
            reject(new Error(`Request timed out (${expectedMsgType}).`));
        }, timeoutMs);

        const sub = api.onMessage().subscribe(({ data }: any) => {
            if (settled) return;
            if (data?.echo_req?.req_id !== reqId) return;

            if (data.error) {
                settled = true;
                window.clearTimeout(timer);
                sub.unsubscribe();
                reject(new Error(data.error.message || `API error on ${expectedMsgType}`));
                return;
            }

            if (data.msg_type === expectedMsgType) {
                settled = true;
                window.clearTimeout(timer);
                sub.unsubscribe();
                resolve(data as T);
            }
        });

        Promise.resolve(api.send({ ...payload, req_id: reqId })).catch((err: any) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            sub.unsubscribe();
            reject(new Error(err?.error?.message || err?.message || `Failed to send ${expectedMsgType}`));
        });
    });
};

/**
 * Independently executes a single 1-tick digit Over/Under contract using
 * the app's existing Deriv WebSocket/auth session (api_base.api).
 */
export const executeEdgeScannerTrade = async ({
    symbol,
    currency,
    stake,
    spec,
    onWatchingContract,
}: ExecuteTradeParams): Promise<ExecuteTradeResult> => {
    const api = api_base.api;
    if (!api) {
        throw new Error('Deriv API connection is not initialized.');
    }

    // 1. Request proposal (note: versioned api.derivws.com/trading/v1 uses underlying_symbol)
    const proposalData = await sendWithReqId<any>(
        {
            proposal: 1,
            amount: Number(stake.toFixed(2)),
            basis: 'stake',
            contract_type: spec.contractType,
            currency: currency || 'USD',
            duration: 1,
            duration_unit: 't',
            underlying_symbol: symbol,
            barrier: String(spec.barrier),
        },
        'proposal',
        12000
    );

    const proposal = proposalData?.proposal;
    if (!proposal?.id) {
        throw new Error('Proposal did not return a valid contract ID.');
    }

    const askPrice = Number(proposal.ask_price ?? stake);

    // 2. Buy contract
    const buyData = await sendWithReqId<any>(
        {
            buy: proposal.id,
            price: askPrice,
        },
        'buy',
        12000
    );

    const contractId = Number(buyData?.buy?.contract_id);
    const buyPrice = Number(buyData?.buy?.buy_price ?? askPrice);
    if (!Number.isFinite(contractId) || contractId <= 0) {
        throw new Error('Buy response did not return a valid contract_id.');
    }

    onWatchingContract?.(contractId);

    // 3. Watch contract outcome via proposal_open_contract
    return new Promise<ExecuteTradeResult>((resolve, reject) => {
        let settled = false;
        let subId: string | null = null;
        const watchReqId = reqIdCounter++;

        const cleanup = () => {
            window.clearTimeout(timer);
            sub.unsubscribe();
            if (subId && api_base.api) {
                Promise.resolve(api_base.api.send({ forget: subId })).catch(() => {});
                subId = null;
            }
        };

        const timer = window.setTimeout(() => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(new Error(`Timed out waiting for contract #${contractId} settlement.`));
        }, 30000);

        const sub = api.onMessage().subscribe(({ data }: any) => {
            if (settled) return;
            if (data?.msg_type !== 'proposal_open_contract') return;

            const poc = data.proposal_open_contract;
            if (data.echo_req?.req_id !== watchReqId && Number(poc?.contract_id) !== contractId) {
                return;
            }

            if (data.subscription?.id) {
                subId = data.subscription.id;
            }

            if (data.error) {
                settled = true;
                cleanup();
                reject(new Error(data.error.message || `Error watching contract #${contractId}`));
                return;
            }

            if (!poc || Number(poc.contract_id) !== contractId) return;

            if (Number(poc.is_sold) === 1 || poc.status === 'won' || poc.status === 'lost') {
                settled = true;
                const profit = Number(poc.profit ?? 0);
                const won = poc.status === 'won' || profit > 0;
                const payout = Number(poc.payout ?? 0);
                const formatSpot = (val: unknown): string | undefined => {
                    if (val === undefined || val === null || val === '') return undefined;
                    if (typeof val === 'string') return val;
                    if (typeof val === 'number' && Number.isFinite(val)) {
                        const pip = Number.isInteger(poc.pip_size) ? poc.pip_size : undefined;
                        return pip !== undefined ? val.toFixed(pip) : String(val);
                    }
                    return String(val);
                };
                const lastTickFromStream =
                    Array.isArray(poc.tick_stream) && poc.tick_stream.length > 0
                        ? poc.tick_stream[poc.tick_stream.length - 1]
                        : null;
                const exitTickDisplay =
                    formatSpot(poc.exit_spot_display_value) ??
                    formatSpot(poc.exit_tick_display_value) ??
                    formatSpot(poc.exit_spot) ??
                    formatSpot(poc.exit_tick) ??
                    formatSpot(poc.sell_spot_display_value) ??
                    formatSpot(poc.sell_spot) ??
                    formatSpot(poc.current_spot_display_value) ??
                    formatSpot(poc.current_spot) ??
                    formatSpot(lastTickFromStream?.tick_display_value) ??
                    formatSpot(lastTickFromStream?.tick);

                cleanup();
                resolve({
                    contractId,
                    symbol,
                    stake: buyPrice,
                    profit: Number(profit.toFixed(2)),
                    won,
                    buyPrice,
                    payout,
                    exitTickDisplay,
                });
            }
        });

        Promise.resolve(
            api.send({
                proposal_open_contract: 1,
                contract_id: contractId,
                subscribe: 1,
                req_id: watchReqId,
            })
        ).catch((err: any) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(new Error(err?.error?.message || err?.message || `Failed to watch contract #${contractId}`));
        });
    });
};
