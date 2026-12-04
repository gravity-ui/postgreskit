import type {Model} from 'objection';
import type {PGDispatcher} from './dispatcher';

export type TopologyMode = 'primary-replica' | 'proxy';

export interface PGConnectionStatus {
    readonly host: string;
    readonly healthy: boolean;
    readonly latency: number;
}

export type PGConnectionRole = 'primary' | 'replica' | 'unknown';

export interface PGPrimaryReplicaConnectionStatus extends PGConnectionStatus {
    readonly role: PGConnectionRole;
}

export interface PGPrimaryReplicaHealthcheckStatus {
    readonly topologyMode: 'primary-replica';
    readonly connections: readonly PGPrimaryReplicaConnectionStatus[];
}

export interface PGProxyHealthcheckStatus {
    readonly topologyMode: 'proxy';
    readonly connections: readonly PGConnectionStatus[];
}

export type PGHealthcheckStatus = PGPrimaryReplicaHealthcheckStatus | PGProxyHealthcheckStatus;

export type PGHealthcheckHandler = (status: PGHealthcheckStatus) => void;

export interface PDOptions {
    healthcheckInterval: number;
    healthcheckTimeout: number;
    /** Use a separate pool with at most one connection per endpoint for health checks. */
    isolateHealthcheck?: boolean;
    suppressStatusLogs: boolean;
    /**
     * suppresses only [Database current status] logs, preserving dispatcher errors and other logs
     */
    suppressHealthcheckStatusLogs?: boolean;
    beforeTerminate: () => Promise<void>;
    topologyMode: TopologyMode;
    latencyToleranceMs: number;
}

export type Dict = {[key: string]: unknown};

interface ExInfoLogger {
    (message: string, extra?: Dict): void;
}

interface ExErrorLogger {
    (message: string, error?: Error | unknown, extra?: Dict): void;
}

export interface ExLogger {
    info: ExInfoLogger;
    error: ExErrorLogger;
}

export declare class BaseModel extends Model {
    static set db(value: PGDispatcher);
    static get primary(): InstanceType<typeof PGDispatcher>['primary'];
    get primary(): InstanceType<typeof PGDispatcher>['primary'];
    static get replica(): InstanceType<typeof PGDispatcher>['replica'];
    get replica(): InstanceType<typeof PGDispatcher>['replica'];
}
