// Expand the compact UI test inputs into full v2 aggregates before transport.
// Malformed-response tests alter the resulting wire data, after this step.
globalThis.snapshotFixture = function (input) {
    const data = structuredClone(input);
    const periods = data.period_valuations;
    const week = periods["7"];
    const summary = data.summary;
    const catalog = new Map();
    Object.assign(summary, {total_transactions: 0, historical_points: 0, transactions_7d: 0,
        volume_7d: 0, turnover_7d: 0, active_items_7d: 0});
    for (const item of data.items) {
        const id = item.id;
        catalog.set(id, item);
        for (const [days, entries] of Object.entries(periods)) {
            const price = entries[id] ?? item;
            const volume = price.unit_price === null ? 0 : (item.transactions_7d ?? 1);
            entries[id] = {unit_price: price.unit_price, stack_price: price.stack_price,
                price_change: price.price_change ?? (days === "7" ? item.price_change_7d : null),
                transactions: volume, volume, turnover: volume * price.unit_price};
        }
        Object.assign(item, {unit_price: periods["30"][id].unit_price, stack_price: periods["30"][id].stack_price,
            transactions_7d: week[id].transactions, volume_7d: week[id].volume, turnover_7d: week[id].turnover,
            price_change_7d: week[id].price_change, volume_change_7d: item.volume_change_7d ?? null});
        summary.transactions_7d += item.transactions_7d;
        summary.volume_7d += item.volume_7d;
        summary.turnover_7d += item.turnover_7d;
        if (item.transactions_7d) summary.active_items_7d++;
        for (const record of data.history[id] ??= []) {
            record.volume ??= 64;
            record.transactions = 1;
            record.turnover = record.price * record.volume / 64;
            summary.total_transactions++;
            summary.historical_points++;
        }
    }
    for (const key of Object.keys(data.trends)) {
        data.trends[key] = data.trends[key].map(({id}) => ({...catalog.get(id),
            stack_price: week[id].stack_price, unit_price: week[id].unit_price}));
    }
    return data;
};
