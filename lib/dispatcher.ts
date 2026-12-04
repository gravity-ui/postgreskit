import {URL} from 'url';

import knexBuilder from 'knex';
import type {Knex} from 'knex';

import type {
    Dict,
    ExLogger,
    PDOptions,
    PGConnectionRole,
    PGHealthcheckHandler,
    PGHealthcheckStatus,
} from './types';

import Timeout = NodeJS.Timer;

interface InfoLogger {
    (input: {message: string; data?: Dict}): void;
}

interface ErrorLogger {
    (
        input:
            | {message: string; error?: Error; data?: Dict}
            | {message?: string; error: Error; data?: Dict},
    ): void;
}

export interface PDConstructorArgs {
    connections: string[];
    options: PDOptions;
    knexOptions?: Knex.Config;
    logger: ExLogger;

    onKnexCreated?: (knex: Knex) => void;
    onHealthcheck?: PGHealthcheckHandler;
}

interface PDConnection {
    host: string;
    knex: Knex;
    healthcheckKnex?: Knex;
    pendingHealthcheck?: Promise<void>;
    primary: boolean;
    healthy: boolean;
    latency: number;
}

interface PDCheckupResult {
    pingOk: boolean;
    primary: boolean;
}

function createHealthcheckKnex(
    connectionString: string,
    knexOptions: Knex.Config,
    {isolateHealthcheck, healthcheckTimeout}: PDOptions,
): Knex | undefined {
    if (!isolateHealthcheck) {
        return undefined;
    }

    return knexBuilder({
        ...knexOptions,
        client: 'pg',
        connection: connectionString,
        acquireConnectionTimeout: healthcheckTimeout,
        pool: {
            ...knexOptions.pool,
            min: 0,
            max: 1,
            acquireTimeoutMillis: healthcheckTimeout,
        },
    });
}

function validateLatencyToleranceMs(latencyToleranceMs: number): number {
    if (!Number.isFinite(latencyToleranceMs) || latencyToleranceMs < 0) {
        throw new Error('latencyToleranceMs must be a non-negative finite number');
    }

    return latencyToleranceMs;
}

export class PDError extends Error {
    code?: string;
}

export class PGDispatcher {
    knexOptions: Knex.Config;

    private connections: PDConnection[];
    private options: PDOptions;
    private logger: {info: InfoLogger; error: ErrorLogger};
    private onHealthcheck?: PGHealthcheckHandler;
    private hcTimer?: Timeout | null;
    private isInit = false;
    private isTerminating = false;
    private readonly latencyToleranceMs: number;
    private cachedConnection?: PDConnection;

    constructor({
        connections = [],
        options,
        knexOptions = {},
        logger,
        onKnexCreated,
        onHealthcheck,
    }: PDConstructorArgs) {
        if (!connections.length) {
            throw new Error('Empty connections list is not allowed');
        }

        this.latencyToleranceMs = validateLatencyToleranceMs(options.latencyToleranceMs);

        this.connections = connections.map((connectionString) => {
            const url = new URL(connectionString);
            const knex = knexBuilder({
                ...knexOptions,
                client: 'pg',
                connection: connectionString,
            });
            onKnexCreated?.(knex);

            const healthcheckKnex = createHealthcheckKnex(connectionString, knexOptions, options);

            return {
                host: url.hostname,
                knex,
                healthcheckKnex,
                primary: false,
                healthy: false,
                latency: Infinity,
            };
        });
        this.options = options;
        this.knexOptions = knexOptions;
        this.onHealthcheck = onHealthcheck;

        this.logger = {
            info: ({message, data}) => {
                if (!this.options.suppressStatusLogs) {
                    logger.info(message, data);
                }
            },
            error: ({message, error, data}) => {
                if (!this.options.suppressStatusLogs) {
                    const messageToReport = message || 'Error without description';
                    const errorToReport = error || new Error(messageToReport);
                    logger.error('PGDispatcher error', errorToReport, data);
                }
            },
        };

        this.initHealthcheck().catch((error) => {
            this.logger.error({error});
        });
    }

    get knexConfig() {
        return this.knexOptions;
    }

    async ready() {
        if (!this.isInit) {
            await this.knexReady();
            await Promise.all(this.connections.map((c) => this.checkDatabase(c)));

            this.isInit = true;
        }

        return Promise.resolve();
    }

    terminate() {
        this.isTerminating = true;

        if (this.hcTimer) {
            clearInterval(this.hcTimer);
        }

        return Promise.all(
            this.connections.map((c) =>
                Promise.all([c.knex.destroy(), c.healthcheckKnex?.destroy()])
                    .then(() => {
                        this.logger.info({
                            message: 'Connection successfully terminated',
                            data: {host: c.host},
                        });
                    })
                    .catch((error) =>
                        this.logger.error({
                            message: 'Error during connection terminating',
                            error,
                            data: {host: c.host},
                        }),
                    ),
            ),
        );
    }

    get primary() {
        this.checkConnectionsAvailability();

        if (this.isProxyMode) {
            return this.selectedHealthyConnection.knex;
        }

        const primaryConnections = this.connections.filter((c) => c.primary);
        if (primaryConnections.length > 1) {
            this.logger.error({
                message: 'Multiple primary connections detected, something is wrong',
                data: {
                    primaryConnections: primaryConnections.map((c) => c.host),
                },
            });
        }

        const primaryConnection = primaryConnections[0];
        if (!primaryConnection) {
            const error = new PDError('No primary connection available');
            error.code = 'ERR_DB_READ_ONLY';
            throw error;
        }
        return primaryConnection.knex;
    }

    get replica() {
        this.checkConnectionsAvailability();

        if (this.isProxyMode) {
            return this.selectedHealthyConnection.knex;
        }

        const replicaConnections = this.healthyConnections.filter((c) => !c.primary);
        if (replicaConnections.length) {
            return this.selectConnectionWithinLatencyWindow(replicaConnections).knex;
        }

        if (this.connections.length > 1) {
            this.logger.error({message: 'No alive replica available, using master for read'});
        }

        if (this.healthyConnections.length) {
            return this.healthyConnections[0].knex;
        } else {
            const error = new PDError('No connections available');
            error.code = 'ERR_DB_UNAVAILABLE';
            throw error;
        }
    }

    private async initHealthcheck() {
        await this.knexReady();

        if (this.isTerminating) {
            return;
        }

        const performHealthcheck = () => {
            const checkups = this.connections.map((connection) =>
                this.checkDatabase(connection).catch((error) => {
                    this.logger.error({message: 'Unhandled error during database checkup', error});
                    connection.healthy = false;
                    connection.primary = false;
                }),
            );
            Promise.all(checkups).then(() => {
                this.cachedConnection = undefined;
                // Connections hold shared current state; this is not an isolated per-cycle result.
                const status = this.getHealthcheckStatus();
                if (!this.options.suppressHealthcheckStatusLogs) {
                    this.logger.info({
                        message: 'Database current status',
                        data: {
                            ...(this.isProxyMode ? {topologyMode: this.options.topologyMode} : {}),
                            connections: this.connections.map((connection) => ({
                                host: connection.host,
                                ...(this.isProxyMode ? {} : {primary: connection.primary}),
                                healthy: connection.healthy,
                                latency: connection.latency,
                            })),
                        },
                    });
                }
                this.notifyHealthcheck(status);
            });
        };

        performHealthcheck();

        this.hcTimer = setInterval(() => {
            performHealthcheck();
        }, this.options.healthcheckInterval);
    }

    private async performCheckupQuery(knex: Knex): Promise<PDCheckupResult> {
        if (this.isProxyMode) {
            await knex.raw('SELECT 1;').timeout(this.options.healthcheckTimeout);

            return {pingOk: true, primary: false};
        }

        const result = await knex
            .raw('SELECT pg_is_in_recovery();')
            .timeout(this.options.healthcheckTimeout);

        const isReplica =
            result && result.rows && result.rows[0] && result.rows[0].pg_is_in_recovery;

        const pingOk = typeof isReplica === 'boolean';
        const isPrimary = pingOk && isReplica === false;

        return {pingOk, primary: isPrimary};
    }

    private checkDatabase(connection: PDConnection): Promise<void> {
        if (!connection.healthcheckKnex) {
            return this.runDatabaseCheck(connection);
        }

        connection.pendingHealthcheck ??= this.runDatabaseCheck(connection).finally(() => {
            connection.pendingHealthcheck = undefined;
        });

        return connection.pendingHealthcheck;
    }

    private async runDatabaseCheck(connection: PDConnection) {
        let deadline: ReturnType<typeof setTimeout> | undefined;

        try {
            const startTime = new Date().getTime();
            type RaceCheckupResult = PDCheckupResult | null;
            const checkupResult: RaceCheckupResult = (await Promise.race([
                Promise.resolve(
                    this.performCheckupQuery(connection.healthcheckKnex ?? connection.knex),
                ).catch((error) => {
                    this.logger.error({message: 'Error performing database checkup', error});
                }),
                new Promise((resolve) => {
                    deadline = setTimeout(
                        () => resolve(null),
                        this.options.healthcheckTimeout + 10,
                    );
                }),
            ])) as RaceCheckupResult;
            connection.latency = new Date().getTime() - startTime;

            if (checkupResult) {
                connection.healthy = checkupResult.pingOk;
                connection.primary = checkupResult.primary;
            } else {
                if (connection.latency > this.options.healthcheckTimeout) {
                    this.logger.error({
                        message: 'Database checkup timeouted',
                        data: {host: connection.host},
                    });
                } else {
                    this.logger.error({
                        message: 'Database checkup failed',
                        data: {host: connection.host},
                    });
                }

                connection.healthy = false;
                connection.primary = false;
            }
        } catch (error) {
            connection.healthy = false;
            connection.primary = false;
            this.logger.error({
                message: 'Database checkup failed',
                error: error as Error,
                data: {host: connection.host},
            });
        } finally {
            if (deadline !== undefined) {
                clearTimeout(deadline);
            }
        }
    }

    private async knexReady() {
        await Promise.all(this.connections.map((c) => c.knex));
    }

    private getHealthcheckStatus(): PGHealthcheckStatus {
        if (this.isProxyMode) {
            return {
                topologyMode: 'proxy',
                connections: this.connections.map((connection) => ({
                    host: connection.host,
                    healthy: connection.healthy,
                    latency: connection.latency,
                })),
            };
        }

        return {
            topologyMode: 'primary-replica',
            connections: this.connections.map((connection) => ({
                host: connection.host,
                role: this.getConnectionRole(connection),
                healthy: connection.healthy,
                latency: connection.latency,
            })),
        };
    }

    private getConnectionRole(connection: PDConnection): PGConnectionRole {
        if (!connection.healthy) {
            return 'unknown';
        }

        return connection.primary ? 'primary' : 'replica';
    }

    private notifyHealthcheck(status: PGHealthcheckStatus) {
        if (!this.onHealthcheck || this.isTerminating) {
            return;
        }

        try {
            this.onHealthcheck(status);
        } catch (error) {
            this.reportHealthcheckCallbackError(error);
        }
    }

    private reportHealthcheckCallbackError(error: unknown) {
        this.logger.error({
            message: 'Database healthcheck callback failed',
            error: error as Error,
        });
    }

    private get healthyConnections() {
        return this.connections.filter((c) => c.healthy);
    }

    private get isProxyMode() {
        return this.options.topologyMode === 'proxy';
    }

    private get selectedHealthyConnection() {
        return this.selectConnectionWithinLatencyWindow(this.healthyConnections);
    }

    private selectConnectionWithinLatencyWindow(candidates: PDConnection[]) {
        if (this.cachedConnection && candidates.includes(this.cachedConnection)) {
            return this.cachedConnection;
        }

        if (candidates.length === 1) {
            this.cachedConnection = candidates[0];
            return this.cachedConnection;
        }

        const minLatency = candidates.reduce((min, c) => Math.min(min, c.latency), Infinity);
        const maxLatency = minLatency + this.latencyToleranceMs;
        const eligible = candidates.filter((c) => c.latency <= maxLatency);

        this.cachedConnection = eligible[Math.floor(Math.random() * eligible.length)];

        return this.cachedConnection;
    }

    private checkConnectionsAvailability() {
        if (!this.healthyConnections.length) {
            const error = new PDError('No connections available');
            error.code = 'ERR_DB_NOT_AVAILABLE';
            throw error;
        }
    }
}
