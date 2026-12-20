// An in-process substitute for the two Readwise endpoints. No external I/O.
export async function example(request: Request) {
  const token = request.headers.get("authorization")?.slice(6);
  const url = new URL(request.url);
  const auth = url.pathname.endsWith("/auth/");
  if (token === "limited") return new Response(null, { status: 429 });
  if (token === "offline") throw Error("offline");
  if (!token?.startsWith("demo-") && !(auth && token === "revoked"))
    return new Response(null, { status: 401 });
  if (auth) return new Response(null, { status: 204 });
  const edited = url.searchParams.has("updatedAfter");
  return Response.json({
    nextPageCursor: null,
    results: [
      {
        user_book_id: 42,
        title: "A Room of One’s Own",
        author: "Virginia Woolf",
        source_url: "https://en.wikisource.org/wiki/A_Room_of_One%27s_Own",
        highlights: [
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
