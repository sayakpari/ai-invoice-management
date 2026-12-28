'use strict';
/** Database connection settings (src/config/db.js). mongoose.connect is replaced: nothing connects. */
require('./setupEnv');
const dns = require('dns');
const { describe, test, afterEach } = require('node:test');
const { spyOn } = require('jest-mock');
const { expect } = require('expect');
const mongoose = require('mongoose');
const env = require('../src/config/env');
const { connectDB, connectOptions } = require('../src/config/db');

const ATLAS = 'mongodb+srv://u:p@cluster0.example.mongodb.net';
const spies = [];
const spy = (...args) => { const s = spyOn(...args); spies.push(s); return s; };
afterEach(() => { spies.splice(0).forEach((s) => s.mockRestore()); env.dnsServers = []; });

describe('MongoDB connection', () => {
  test('uses ai_invoice when the connection string names no database', () => {
    for (const uri of [ATLAS, `${ATLAS}/`, `${ATLAS}/?retryWrites=true`]) expect(connectOptions(uri).dbName).toBe('ai_invoice');
  });

  test('keeps the database named in the connection string', () => {
    for (const uri of [`${ATLAS}/shop`, `${ATLAS}/shop?retryWrites=true`, 'mongodb://127.0.0.1:27017/ai_invoice']) {
      expect(connectOptions(uri)).not.toHaveProperty('dbName');
    }
  });

  test('DNS_SERVERS is applied before connecting, and left alone when empty', async () => {
    const setServers = spy(dns, 'setServers').mockImplementation(() => {});
    spy(mongoose, 'connect').mockImplementation(async () => {});
    await connectDB(ATLAS);
    expect(setServers).not.toHaveBeenCalled();
    env.dnsServers = ['1.1.1.1', '8.8.8.8'];
    await connectDB(ATLAS);
    expect(setServers).toHaveBeenCalledWith(['1.1.1.1', '8.8.8.8']);
  });

  test('a refused DNS lookup explains the fix without showing the connection string', async () => {
    spy(mongoose, 'connect').mockImplementation(async () => {
      throw Object.assign(new Error('querySrv ECONNREFUSED _mongodb._tcp.cluster0.example.mongodb.net'), { syscall: 'querySrv', code: 'ECONNREFUSED' });
    });
    const err = await connectDB(ATLAS).catch((e) => e);
    expect(err.message).toMatch(/DNS_SERVERS=1\.1\.1\.1/);
    expect(err.message).not.toMatch(/cluster0/);
  });

  test('tests never see the database address from backend/.env', () => {
    expect(env.MONGODB_URI).toBe('');
    expect(env.dnsServers).toEqual([]);
  });

  test('DNS_SERVERS must be IP addresses', () => {
    expect(env.loadEnv({ NODE_ENV: 'test', DNS_SERVERS: '1.1.1.1, 8.8.8.8' }).env.dnsServers).toEqual(['1.1.1.1', '8.8.8.8']);
    expect(env.loadEnv({ NODE_ENV: 'test', DNS_SERVERS: 'my-dns' }).errors[0]).toMatch(/DNS_SERVERS/);
  });
});
