export const config={
  "slug": "forgestride",
  "fields": [
    {
      "id": "repos",
      "label": "Public repositories",
      "value": "Bloodstride-Labs/mathstride\nBloodstride-Labs/bloodframe",
      "kind": "text",
      "rows": 4
    },
    {
      "id": "budget",
      "label": "Maximum requests",
      "value": 6,
      "kind": "number",
      "min": 1,
      "max": 20,
      "step": 1
    },
    {
      "id": "pages",
      "label": "Pages per repository",
      "value": 3,
      "kind": "number",
      "min": 1,
      "max": 10,
      "step": 1
    }
  ]
}
