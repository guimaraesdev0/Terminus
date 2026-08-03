export function textResult(title: string, payload: unknown) {
  const structuredContent = payload && typeof payload === 'object'
    ? payload as Record<string, unknown>
    : { value: payload };

  return {
    content: [
      {
        type: 'text' as const,
        text: `${title}\n${JSON.stringify(payload, null, 2)}`
      }
    ],
    structuredContent
  };
}
