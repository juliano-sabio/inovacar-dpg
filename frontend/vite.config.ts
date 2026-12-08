/// <reference types="vitest/config" />
import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ command }) => ({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  // no dev, os dados vêm do build local (../publico); no build, o portal é gravado junto deles
  publicDir: command === 'serve' ? '../publico' : false,
  build: { outDir: '../publico', emptyOutDir: false },
  optimizeDeps: { exclude: ['@duckdb/duckdb-wasm', 'maplibre-gl'] },
  test: { environment: 'node', testTimeout: 60_000 },
}))
