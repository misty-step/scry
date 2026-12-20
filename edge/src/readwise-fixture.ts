// An in-process substitute for the Readwise endpoints. No external I/O.
export async function example(request: Request) {
  const token = request.headers.get("authorization")?.slice(6);
  const url = new URL(request.url);
  const auth = url.pathname.endsWith("/auth/");
  if (token === "limited") return new Response(null, { status: 429 });
  if (token === "offline") throw Error("offline");
  if (!token?.startsWith("demo-") && !(auth && token === "revoked"))
    return new Response(null, { status: 401 });
  if (auth) return new Response(null, { status: 204 });
  if (token?.startsWith("demo-revoked"))
    return new Response(null, { status: 401 });
  const edited = url.searchParams.has("updatedAfter");
  if (url.pathname === "/api/v3/list/") {
    const second = url.searchParams.has("pageCursor");
    const location = url.searchParams.get("location");
    if (location !== "later")
      return Response.json({ nextPageCursor: null, results: [] });
    if (second && token.startsWith("demo-reader-limit"))
      return new Response(null, {
        status: 429,
        headers: { "Retry-After": "30" },
      });
    if (second && token.startsWith("demo-reader-stop"))
      return new Response(null, { status: 500 });
    return Response.json({
      nextPageCursor: second ? null : "more",
      results: second
        ? [
            {
              id: "noise",
              location: "feed",
              category: "rss",
              title: "Unopened feed item",
            },
          ]
        : [
            {
              id: "101",
              location,
              category: "article",
              author: "Francis Bacon",
              title: edited ? "Of Studies (1625)" : "Of Studies",
              source_url:
                "https://en.wikisource.org/wiki/The_Works_of_Francis_Bacon/Volume_1/Essays/Of_Studies",
              summary: edited
                ? "Reading makes a full mind; conversation makes a ready one."
                : "Reading makes a full mind; writing makes an exact one.",
              notes: edited
                ? "Discuss the essay with a friend."
                : "Write a sentence after each chapter.",
            },
          ],
    });
  }
  // Fail only after sending one page of would-be changes. No fixture routes
  // or request-controlled endpoint URLs are exposed by the Worker.
  const limited = token?.startsWith("demo-limited");
  const offline = token?.startsWith("demo-offline");
  if (url.searchParams.has("pageCursor")) {
    if (limited) return new Response(null, { status: 429 });
    if (offline) throw Error("offline");
  }
  return Response.json({
    nextPageCursor: limited || offline ? "next" : null,
    results: [
      {
        user_book_id: 42,
        title: "A Room of One’s Own",
        author: "Virginia Woolf",
        source_url: "https://en.wikisource.org/wiki/A_Room_of_One%27s_Own",
        highlights: [
          ...(limited || offline
            ? [{ id: 103, text: "This passage is on an incomplete page." }]
            : []),
          {
            id: 101,
            text: "One cannot think well, love well, sleep well, if one has not dined well.",
            note: edited
              ? "A reminder to eat before I sit down to write."
              : "The body matters, too.",
          },
          ...(edited
            ? [
                {
                  id: 102,
                  text: "I would venture to guess that Anon, who wrote so many poems without signing them, was often a woman.",
                },
              ]
            : []),
        ],
      },
    ],
  });
}
