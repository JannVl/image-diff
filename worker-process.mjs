import db from './database.mjs';
import { compareImages } from './worker.mjs';
import path from 'node:path';
import fs from 'node:fs/promises';

const jobsDirectory = path.resolve('jobs');

try {
    db.exec("PRAGMA busy_timeout = 5000;");
    db.exec("UPDATE jobs SET status = 'queued', started_at = NULL, finished_at = NULL, updated_at = datetime('now') WHERE status = 'processing';");
} catch (err) {
    console.warn("База данных еще не готова, ожидаем...", err.message);
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function processNextJob() {
    const job = db.prepare(`
        SELECT id, threshold
        FROM jobs
        WHERE status = 'queued'
        ORDER BY created_at ASC
        LIMIT 1
    `).get();

    if (!job) return false;

    const now = new Date().toISOString();

    const update = db.prepare(`
        UPDATE jobs
        SET status = 'processing', started_at = ?, finished_at = NULL, updated_at = ?
        WHERE id = ? AND status = 'queued'
    `).run(now, now, job.id);

    if (update.changes === 0) return true;

    const directory = path.join(jobsDirectory, job.id);

    try {
        await fs.access(path.join(directory, 'a.png'));
        await fs.access(path.join(directory, 'b.png'));

        const report = await compareImages(
            path.join(directory, 'a.png'),
            path.join(directory, 'b.png'),
            directory,
            job.threshold
        );

        const finishedAt = new Date().toISOString();

        db.prepare(`
            UPDATE jobs
            SET status = 'completed', result = ?, error = NULL,
                finished_at = ?, updated_at = ?
            WHERE id = ?
        `).run(JSON.stringify(report), finishedAt, finishedAt, job.id);

        console.log(`Задание ${job.id} выполнено`);
    } catch (error) {
        const finishedAt = new Date().toISOString();

        db.prepare(`
            UPDATE jobs
            SET status = 'failed', error = ?,
                finished_at = ?, updated_at = ?
            WHERE id = ?
        `).run(error.message, finishedAt, finishedAt, job.id);

        console.error(`Ошибка задания ${job.id}: ${error.message}`);
    }

    return true;
}

console.log('Отдельный обработчик запущен. Ожидание заданий...');

while (true) {
    try {
        const processed = await processNextJob();
        if (!processed) await sleep(1000);
    } catch (error) {
        console.error('Ошибка обработчика:', error.message);
        await sleep(2000);
    }
}
