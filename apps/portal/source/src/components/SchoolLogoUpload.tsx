import React, { useCallback, useState } from 'react';
import { Alert, App, Avatar, Button, Space, Typography, Upload } from 'antd';
import type { UploadProps } from 'antd';
import { DeleteOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { apiClient, API } from '../services/api';
import { resolveSafeLogoUrl } from '../utils/schoolLogo';

const { Text } = Typography;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_LOGO_BYTES = 512 * 1024;

export interface SchoolLogoUploadProps {
  currentLogo: string | null;
  onUploaded?: (url: string) => void | Promise<void>;
  onRemoved?: () => void | Promise<void>;
}

export const SchoolLogoUpload: React.FC<SchoolLogoUploadProps> = ({
  currentLogo,
  onUploaded,
  onRemoved,
}) => {
  const { message } = App.useApp();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previewSrc = resolveSafeLogoUrl(currentLogo) || undefined;

  const beforeUpload: NonNullable<UploadProps['beforeUpload']> = useCallback(
    (file) => {
      if (!ALLOWED_MIME_TYPES.has(file.type)) {
        const msg = 'Upload a JPEG, PNG or WebP image under 512 KB.';
        setError(msg);
        message.error(msg);
        return Upload.LIST_IGNORE;
      }
      if (file.size === 0) {
        const msg = 'Choose a non-empty logo image before uploading.';
        setError(msg);
        message.error(msg);
        return Upload.LIST_IGNORE;
      }
      if (file.size > MAX_LOGO_BYTES) {
        const msg = 'File is too large. Maximum size is 512 KB.';
        setError(msg);
        message.error(msg);
        return Upload.LIST_IGNORE;
      }
      setError(null);
      return true;
    },
    [message]
  );

  const customRequest: NonNullable<UploadProps['customRequest']> = useCallback(
    (options) => {
      const file = options.file;
      if (!(file instanceof Blob)) {
        options.onError?.(new Error('Invalid logo file.'));
        return;
      }
      setUploading(true);
      setError(null);
      apiClient
        .post(API.schoolLogoApi, file, {
          headers: { 'Content-Type': file.type },
        })
        .then(async (response) => {
          const uploadedUrl =
            typeof response.data?.data?.url === 'string' ? response.data.data.url : '';
          message.success(response.data?.message || 'School logo saved.');
          options.onSuccess?.(response.data);
          if (uploadedUrl) {
            await onUploaded?.(uploadedUrl);
          }
        })
        .catch((requestError: any) => {
          const msg = requestError?.response?.data?.message || 'Logo upload failed.';
          setError(msg);
          options.onError?.(requestError);
        })
        .finally(() => {
          setUploading(false);
        });
    },
    [message, onUploaded]
  );

  const removeLogo = useCallback(async () => {
    setUploading(true);
    setError(null);
    try {
      const response = await apiClient.delete(API.schoolLogoApi);
      message.success(response.data?.message || 'School logo removed.');
      await onRemoved?.();
    } catch (requestError: any) {
      setError(requestError?.response?.data?.message || 'Could not remove logo.');
    } finally {
      setUploading(false);
    }
  }, [message, onRemoved]);

  return (
    <Space direction="vertical" size="small" style={{ width: '100%' }}>
      <Text strong>School logo</Text>
      <Text type="secondary">
        Displayed on the navigation bar, browser tab icon, ID cards, and certificates. Use a square
        PNG, JPEG, or WebP image under 512 KB.
      </Text>
      {error && <Alert type="error" showIcon message={error} />}
      <Space align="start" size="middle">
        <Avatar
          className="gk-school-logo-preview"
          shape="square"
          size={72}
          src={previewSrc}
          alt="School logo"
          icon={<PlusOutlined />}
          style={{ background: previewSrc ? 'transparent' : '#f0f0f0', color: '#999' }}
        />
        <Space direction="vertical" size="small">
          <Upload
            accept="image/jpeg,image/png,image/webp"
            showUploadList={false}
            beforeUpload={beforeUpload}
            customRequest={customRequest}
            disabled={uploading}
          >
            <Button icon={<UploadOutlined />} loading={uploading}>
              {previewSrc ? 'Replace' : 'Upload logo'}
            </Button>
          </Upload>
          {previewSrc && (
            <Button
              danger
              icon={<DeleteOutlined />}
              size="small"
              loading={uploading}
              onClick={removeLogo}
            >
              Remove
            </Button>
          )}
        </Space>
      </Space>
    </Space>
  );
};
