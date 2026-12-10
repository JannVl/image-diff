import express from 'express';
import multer from 'multer';
import sharp from 'sharp';
import path from 'node:path';
import fs from 'node:fs/promises';
import fsSync from 'node:fs'; // Добавлено для синхронной проверки размера файлов
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import db from './database.mjs';

const app = express();
const PORT = 3001;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const jobsDirectory = path.join(__dirname, 'jobs');

// Вспомогательная функция для приведения дат к ISO формату
function formatTime(sqliteTime) {
    if (!sqliteTime) return null;
    if (sqliteTime.includes('T')) return sqliteTime; // Уже в нужном формате
    return sqliteTime.replace(' ', 'T') + '.000Z';
}

// Вспомогательная функция для получения размера файла
function getFileSize(jobId, filename) {
    const filePath = path.join(jobsDirectory, jobId, filename);
    try {
        return fsSync.statSync(filePath).size;
    } catch {
        return 0;
    }
}

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 10 * 1024 * 1024,
        files: 10
    }
});

app.use(express.static(path.join(__dirname, 'public')));
app.use('/jobs', express.static(jobsDirectory));

// 1. Проверка здоровья
app.get('/api/health', (req, res) => {
    res.status(200).json({
        status: 'ok',
        version: '1.0.0',
        topic: '03'
    });
});

// 2. Создание задания
app.post('/api/jobs', upload.array('files', 10), async (req, res) => {
    let jobDirectory;
    let id;

    try {
        let threshold = 0;
        if (req.body.params) {
            try {
                const parsed = JSON.parse(req.body.params);
                threshold = Number(parsed.threshold ?? 0);
            } catch {
                return res.status(400).json({ error: 'Неверный формат JSON в params' });
            }
        } else if (req.body.threshold) {
            threshold = Number(req.body.threshold);
        }

        if (!Number.isInteger(threshold) || threshold < 0 || threshold > 255) {
            return res.status(400).json({ error: 'Порог должен быть целым числом от 0 до 255' });
        }

        if (!req.files || req.files.length !== 2) {
            return res.status(400).json({ error: 'Загрузите ровно два изображения' });
        }

        for (const file of req.files) {
            let metadata;
            try {
                metadata = await sharp(file.buffer).metadata();
            } catch {
                return res.status(400).json({ error: 'Файл не является корректным PNG-изображением' });
            }

            if (metadata.format !== 'png') {
                return res.status(400).json({ error: 'Допускаются только PNG-изображения' });
            }
        }

        id = randomUUID();
        jobDirectory = path.join(jobsDirectory, id);

        await fs.mkdir(jobDirectory, { recursive: true });

        await fs.writeFile(path.join(jobDirectory, 'a.png'), req.files[0].buffer);
        await fs.writeFile(path.join(jobDirectory, 'b.png'), req.files[1].buffer);

        db.prepare(`
            INSERT INTO jobs (id, status, threshold, created_at, updated_at)
            VALUES (?, 'queued', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        `).run(id, threshold);

        res.status(202).json({ id: id, state: 'queued' });

    } catch (error) {
        console.error('Ошибка при создании задания:', error);
        res.status(500).json({ error: 'Внутренняя ошибка сервера' });
    }
});

// 3. Получение списка заданий
app.get('/api/jobs', (req, res) => {
    const rows = db.prepare(`
        SELECT id, status, threshold, created_at, updated_at, started_at, finished_at, error
        FROM jobs
        ORDER BY created_at DESC
        LIMIT 100
    `).all();

    const jobs = rows.map(row => {
        const isSuccess = row.status === 'completed' || row.status === 'succeeded';
        const isFailed = row.status === 'failed';

        return {
            id: row.id,
            state: isSuccess ? 'succeeded' : (row.status === 'processing' ? 'running' : row.status),
            createdAt: formatTime(row.created_at),
            startedAt: formatTime(row.started_at),
            finishedAt: formatTime(row.finished_at),
            error: isFailed ? { code: 'processing_error', message: row.error || 'Ошибка обработки' } : null,
            results: isSuccess ? [
                { 
                    name: 'diff.png', 
                    size: getFileSize(row.id, 'diff.png'), 
                    url: `/api/jobs/${row.id}/results/diff.png` 
                },
                { 
                    name: 'report.json', 
                    size: getFileSize(row.id, 'report.json'), 
                    url: `/api/jobs/${row.id}/results/report.json` 
                }
            ] : []
        };
    });

    res.json({ jobs });
});

// 4. Получение конкретного задания
app.get('/api/jobs/:id', (req, res) => {
    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id);

    if (!job) {
        return res.status(404).json({ error: 'Задание не найдено' });
    }

    const isSuccess = job.status === 'completed' || job.status === 'succeeded';
    const isFailed = job.status === 'failed';

    res.json({
        id: job.id,
        state: isSuccess ? 'succeeded' : (job.status === 'processing' ? 'running' : job.status),
        createdAt: formatTime(job.created_at),
        startedAt: formatTime(job.started_at),
        finishedAt: formatTime(job.finished_at),
        error: isFailed ? { code: 'processing_error', message: job.error || 'Ошибка обработки' } : null,
        results: isSuccess ? [
            { 
                name: 'diff.png', 
                size: getFileSize(job.id, 'diff.png'), 
                url: `/api/jobs/${job.id}/results/diff.png` 
            },
            { 
                name: 'report.json', 
                size: getFileSize(job.id, 'report.json'), 
                url: `/api/jobs/${job.id}/results/report.json` 
            }
        ] : []
    });
});

// 5. Отдача файлов результатов
app.get('/api/jobs/:id/results/:name', (req, res) => {
    const { id, name } = req.params;

    if (name.includes('/') || name.includes('..')) {
        return res.status(400).json({ error: 'Недопустимое имя файла' });
    }

    const filePath = path.join(jobsDirectory, id, name);

    res.sendFile(filePath, (err) => {
        if (err) {
            res.status(404).json({ error: 'Файл результата не найден' });
        }
    });
});

app.listen(PORT, '127.0.0.1', () => {
    console.log(`Server listening on port ${PORT}`);
});
