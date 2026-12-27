import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

export async function convertDocVqa({ annotationsPath, imageRoot, outputPath, split, limit }) {
  const annotations = JSON.parse(await fs.readFile(annotationsPath, 'utf8'));
  if (!Array.isArray(annotations.data)) throw new Error('DocVQA annotation file must contain a data array.');
  const rows = [];
  let missingImages = 0;

  for (const item of annotations.data) {
    if (limit && rows.length >= limit) break;
    if (split && item.data_split && item.data_split !== split) continue;
    if (!item.question || !item.image || !Array.isArray(item.answers) || item.answers.length === 0) continue;
    const imagePath = path.resolve(imageRoot, item.image);
    try {
      await fs.access(imagePath);
    } catch {
      missingImages += 1;
      throw new Error(`Image not found for question ${item.questionId}: ${imagePath}`);
    }
    rows.push({
      id: `docvqa-${item.questionId}`,
      question_id: item.questionId,
      split: item.data_split ?? annotations.dataset_split ?? split ?? 'unspecified',
      image_path: path.relative(path.dirname(path.resolve(outputPath)), imagePath).split(path.sep).join('/'),
      question: item.question,
      truth: item.answers[0],
      truth_answers: item.answers.map(String),
      source: 'DocVQA',
      corruption: 'public_benchmark',
      severity: 'real'
    });
  }
  if (!rows.length) throw new Error('No answer-annotated rows found for the requested split.');
  await fs.mkdir(path.dirname(path.resolve(outputPath)), { recursive: true });
  await fs.writeFile(outputPath, `${rows.map(row => JSON.stringify(row)).join('\n')}\n`);
  return {
    converted: rows.length,
    missingImages,
    outputPath,
    split: split ?? annotations.dataset_split ?? 'all available annotated rows'
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const annotationsPath = argument('--annotations');
  const imageRoot = argument('--images');
  const outputPath = argument('--output', 'data/docvqa.jsonl');
  const limitRaw = argument('--limit');
  if (!annotationsPath || !imageRoot) {
    console.error('Usage: npm run docvqa:convert -- --annotations PATH --images IMAGE_ROOT [--split train] [--limit N] [--output data/docvqa.jsonl]');
    process.exitCode = 2;
  } else {
    try {
      const result = await convertDocVqa({
        annotationsPath,
        imageRoot,
        outputPath,
        split: argument('--split'),
        limit: limitRaw ? Number(limitRaw) : undefined
      });
      console.log(JSON.stringify(result, null, 2));
      console.log('Only convert data you are authorized to access under the DocVQA download terms; this script does not download or redistribute the dataset.');
    } catch (error) {
      console.error(`Conversion stopped: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
