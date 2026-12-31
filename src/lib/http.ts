import { NextResponse } from 'next/server';

export function corsHeaders(): HeadersInit {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, x-user-id, Authorization',
  };
}

export function jsonOk<T>(data: T, status = 200) {
  return NextResponse.json(data, { status, headers: corsHeaders() });
}

export function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: corsHeaders() });
}

export function optionsResponse() {
  return new NextResponse(null, { status: 204, headers: corsHeaders() });
}
