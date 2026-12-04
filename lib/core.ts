import type {Knex} from 'knex';
import _ from 'lodash';
import {type Constructor, Model} from 'objection';

import {defaultDispatcherOptions, defaultExLogger, defaultKnexOptions} from './constants';
import {PGDispatcher} from './dispatcher';
import type {BaseModel, ExLogger, PGHealthcheckHandler, TopologyMode} from './types';

export type {
    PGConnectionRole,
    PGConnectionStatus,
    PGHealthcheckHandler,
    PGHealthcheckStatus,
    PGPrimaryReplicaConnectionStatus,
    PGPrimaryReplicaHealthcheckStatus,
    PGProxyHealthcheckStatus,
    TopologyMode,
} from './types';

export interface CoreDBDispatcherOptions {
    healthcheckInterval?: number;
    healthcheckTimeout?: number;
    /** Use a separate pool with at most one connection per endpoint for health checks. */
    isolateHealthcheck?: boolean;
    suppressStatusLogs?: boolean;
    suppressHealthcheckStatusLogs?: boolean;
    beforeTerminate?: () => Promise<void>;
    topologyMode?: TopologyMode;
    /** Pick randomly among healthy endpoints within this many ms of the fastest. Defaults to 0. */
    latencyToleranceMs?: number;
}

export type GetModelParams = {cancelOnTimeout?: boolean; useLimitInFirst?: boolean};

export interface CoreDBConstructorArgs {
    connectionString: string;
    dispatcherOptions?: CoreDBDispatcherOptions;
    knexOptions?: Knex.Config;
    logger?: ExLogger;
    modelParams?: GetModelParams;
    onKnexCreated?: (knex: Knex) => void;
    onHealthcheck?: PGHealthcheckHandler;
}

export function getModel(params: GetModelParams = {}): typeof BaseModel {
    let _db: PGDispatcher;

    const cancelOnTimeout = Boolean(params.cancelOnTimeout);
    const useLimitInFirst = Boolean(params.useLimitInFirst);

    class CoreBaseModel extends Model {
        static set db(value: PGDispatcher) {
            if (!_db) {
                _db = value;
            }
        }

        static get primary() {
            return _db.primary;
        }

        get primary() {
            return _db.primary;
        }

        static get replica() {
            return _db.replica;
        }

        get replica() {
            return _db.replica;
        }

        static query<M extends Model>(
            this: Constructor<M>,
            ...args: Parameters<typeof Model.query<M>>
        ): ReturnType<typeof Model.query<M>> {
            const query = super.query<M>(...args);

            if (cancelOnTimeout) {
                const originalTimeout = query.timeout;

                query.timeout = (ms, options) => {
                    const optionsWithCancel = {cancel: true, ...(options ?? {})};
                    return originalTimeout.apply(query, [ms, optionsWithCancel]);
                };
            }

            return query;
        }

        static get useLimitInFirst() {
            return useLimitInFirst;
        }
    }

    return CoreBaseModel;
}

export function initDB({
    connectionString,
    dispatcherOptions,
    knexOptions = {},
    logger = defaultExLogger,
    modelParams,
    onKnexCreated,
    onHealthcheck,
}: CoreDBConstructorArgs) {
    if (!connectionString) {
        throw new Error('Empty connection string');
    }
    const mergedKnexOptions = _.merge({}, defaultKnexOptions, knexOptions);
    const mergedDispatcherOptions = _.merge({}, defaultDispatcherOptions, dispatcherOptions);

    const db = new PGDispatcher({
        connections: connectionString.split(','),
        options: mergedDispatcherOptions,
        knexOptions: mergedKnexOptions,
        logger,
        onKnexCreated,
        onHealthcheck,
    });

    const terminate = () => {
        const beforeTerminate = mergedDispatcherOptions.beforeTerminate;

        beforeTerminate()
            .catch(() => {})
            .then(() => db.terminate())
            .catch((error: unknown) => {
                // eslint-disable-next-line no-console
                console.error(error);
            });
    };

    process.on('SIGINT', terminate);

    const CoreBaseModel = getModel(modelParams);
    CoreBaseModel.db = db;

    const helpers = {
        clearDatabase: async function () {
            await db.ready();
            await db.primary.migrate.rollback({}, true);
        },
        rollbackDatabase: async function (args?: {onlyOne: boolean}) {
            await db.ready();

            const onlyOne = args ? args.onlyOne : false;

            if (onlyOne) {
                await db.primary.migrate.down();
            } else {
                await db.primary.migrate.rollback({});
            }
        },
        migrateDatabase: async function (args?: {onlyOne: boolean}) {
            await db.ready();

            const onlyOne = args ? args.onlyOne : false;
            if (onlyOne) {
                await db.primary.migrate.up();
            } else {
                await db.primary.migrate.latest();
            }
        },
        prepareDatabase: async function () {
            await db.primary.migrate.latest();
            await db.primary.seed.run();
        },
    };
    logger.info('Core-db is up and running!');
    return {db, terminate, CoreBaseModel, helpers};
}
