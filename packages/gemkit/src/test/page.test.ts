// Install the DOM shim before Gem initializes.
import '@mantou/gem-ssr';

import test from 'node:test';

import { GemElement } from '@mantou/gem';

import { getPageOptions, layout, page } from '../page';

type Post = { title: string };

const getPost = async (slug: string): Promise<Post> => ({ title: slug });

test('page: checks `params` and `data` against the declared type arguments', ({ assert }) => {
  // The type of `data` comes from `load`
  @page({ load: ({ params }) => getPost(params.slug) })
  class PostPage extends GemElement {
    params?: { slug: string };
    data?: Post;
  }

  // @ts-expect-error The return values of `data` and `load` are inconsistent.
  @page({ load: ({ params }) => getPost(params.slug) })
  class WrongDataPage extends GemElement {
    data?: { name: string };
  }

  // @ts-expect-error `params` and type parameters are inconsistent
  @page<{ slug: string }>()
  class WrongParamsPage extends GemElement {
    params?: { id: string };
  }

  // No `load` and no type specified, thus no validation of `data`, e.g., data from a server-side module
  @page('Post')
  class ServerDataPage extends GemElement {
    data?: Post;
  }

  // @ts-expect-error layout also checks
  @layout({ load: () => getPost('a') })
  class WrongLayout extends GemElement {
    data?: { name: string };
  }

  // Type error does not affect runtime recording options
  for (const cls of [PostPage, WrongDataPage, WrongParamsPage, ServerDataPage, WrongLayout]) {
    assert.equal(typeof getPageOptions(cls), 'object');
  }
  assert.equal(getPageOptions(ServerDataPage).title, 'Post');
});
