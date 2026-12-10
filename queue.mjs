import db from './database.mjs';
import { compareImages } from './worker.mjs';
import path from 'node:path';

const pendingJobs = [];
let isProcessing = false;

export function addJob(job) {
    pendingJobs.push(job);
    processQueue();
}

async function processQueue() {
    if (isProcessing) return;

    isProcessing = true;

    while (pendingJobs.length > 0) {
        const job = pendingJobs.shift();

        try {
            db.prepare(`
                UPDATE jobs
                SET status = ?, updated_at = ?
                WHERE id = ?
            `).run('processing', new Date().toISOString(), job.id);

            const report = await compareImages(
                path.join(job.directory, 'a.png'),
                path.join(job.directory, 'b.png'),
                job.directory,
                job.threshold
            );

            db.prepare(`
                UPDATE jobs
                SET status = ?, result = ?, updated_at = ?
                WHERE id = ?
            `).run(
                'completed',
                JSON.stringify(report),
                new Date().toISOString(),
                job.id
            );

            console.log(`Задание ${job.id} выполнено`);
        } catch (error) {
            db.prepare(`
                UPDATE jobs
                SET status = ?, error = ?, updated_at = ?
                WHERE id = ?
            `).run(
                'failed',
                error.message,
                new Date().toISOString(),
                job.id
            );

            console.error(`Ошибка задания ${job.id}:`, error.message);
        }
    }

    isProcessing = false;
}


