// npm run spend: what the model key has used, straight from the provider.
import './key.mjs';
const r = await fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` } }), { data } = await r.json();
console.log(`$${data.usage.toFixed(3)} used, $${(data.limit_remaining ?? 0).toFixed(2)} left of $${data.limit}`);
