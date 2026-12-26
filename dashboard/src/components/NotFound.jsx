import React from 'react';
import { Link } from 'react-router-dom';
import SiteLayout from './site/SiteLayout';
import { EmptyState } from './ui';
import { IconSearch } from './ui/icons';

const NotFound = () => (
  <SiteLayout title="Not found">
    <div className="site-container" style={{ padding: '96px 24px' }}>
      <EmptyState icon={<IconSearch />} title="Page not found"
        action={<Link to="/" className="btn btn-primary">Back to home</Link>}>
        The page you were looking for does not exist or has moved.
      </EmptyState>
    </div>
  </SiteLayout>
);

export default NotFound;
