import React, { useState } from 'react';
import { Button, message } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { apiClient, API, withDataset } from '../services/api';

/**
 * Triggers a backend CSV export for the dataset a data table renders.
 *
 * The server builds the file from the same tenant-scoped query the table
 * reads, so an export is a download of the live table — never a client-side
 * snapshot. Missing rows download a labelled empty file, which is the honest
 * state of an empty school.
 */
export function ExportButton({ dataset, label = 'Export' }: { dataset: string; label?: string }) {
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const response = await apiClient.get(withDataset(API.exportDatasetApi, dataset), { responseType: 'blob' });
      const blob = new Blob([response.data], { type: 'text/csv;charset=utf-8' });
      const filename = response.headers['content-disposition']?.replace(/^attachment;\s*filename="?(.+)?"?$/, '$1')
        || `gurukul-${dataset}.csv`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      const rows = response.headers['x-export-rows'];
      message.success(rows === '0' ? 'No records to export yet.' : `Exported ${rows} record${rows === '1' ? '' : 's'}.`);
    } catch (error: unknown) {
      const status = (error as {response?: {status?: number}})?.response?.status;
      message.error(status === 403 ? 'Only a school administrator can export data.' : 'Export failed. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button icon={<DownloadOutlined />} loading={busy} onClick={run}>
      {label}
    </Button>
  );
}
