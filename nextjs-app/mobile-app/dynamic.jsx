import React, { lazy, Suspense } from 'react';

export default function dynamic(load, { loading: Loading } = {}) {
  const Component = lazy(load);
  return function LazyComponent(props) {
    return (
      <Suspense fallback={Loading ? <Loading /> : null}>
        <Component {...props} />
      </Suspense>
    );
  };
}
