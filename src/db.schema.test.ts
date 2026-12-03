import { describe, it, expect } from 'vitest';
import { db } from './db';

describe('database schema guard (v38)', () => {
  it('keeps expected schema version', () => {
    expect(db.verno).toBe(38);
  });

  it('includes key tables required by migration path', () => {
    const schema = (db as any)._dbSchema;

    expect(schema).toBeTruthy();
    expect(schema.history).toBeTruthy();
    expect(schema.historySnapshots).toBeTruthy();
    expect(schema.savedPlayers).toBeTruthy();
    expect(schema.savedLocations).toBeTruthy();
    expect(schema.savedCurrentSession).toBeTruthy();
    expect(schema.multiplayerRooms).toBeTruthy();
    expect(schema.savedGameLifecycleContexts).toBeTruthy();
    expect(schema.officialCatalog).toBeUndefined();
    expect(schema.gameCatalog).toBeTruthy();
    expect(schema.officialVersions).toBeTruthy();
    expect(schema.shareCatalog).toBeTruthy();
    expect(schema.catalogSync).toBeTruthy();
    expect(schema.ruleSummaries).toBeTruthy();
    expect(schema.ruleContents).toBeTruthy();
  });

  it('keeps expected primary keys for critical entities', () => {
    const schema = (db as any)._dbSchema;

    expect(schema.history.primKey.keyPath).toBe('id');
    expect(schema.historySnapshots.primKey.keyPath).toBe('id');
    expect(schema.savedPlayers.primKey.keyPath).toBe('id');
    expect(schema.savedLocations.primKey.keyPath).toBe('id');
    expect(schema.savedCurrentSession.primKey.keyPath).toBe('id');
    expect(schema.multiplayerRooms.primKey.keyPath).toBe('roomId');
    expect(schema.multiplayerOutbox).toBeTruthy();
    expect(schema.multiplayerPatchReceipts).toBeTruthy();
    expect(schema.multiplayerParticipantBindings).toBeTruthy();
    expect(schema.savedGameLifecycleContexts.primKey.keyPath).toBe('id');
    expect(schema.ruleSummaries.primKey.keyPath).toBe('bggId');
    expect(schema.ruleContents.primKey.keyPath).toBe('gameId');
  });
});

